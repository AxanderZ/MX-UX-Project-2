import Combine
import Foundation

enum Permission: Equatable { case notAsked, denied, whileUsing, always }

enum Status: Equatable {
    case notSetUp
    case signedOut
    case needsPermission(Permission)
    case notPrecise
    case paused
    case offHours(next: Date)
    case findingLocation
    case outsideArea
    case sharing
    case noConnection
    case notAllowed
}

/// Decides, every couple of seconds, whether the van's position may be sent, and sends it.
///
/// It shares only when all of these are true: signed in, not paused, inside service hours,
/// inside the service area, and holding a fresh GPS reading. When any stops being true it
/// wipes the last position, and keeps trying until that worked.
@MainActor
final class Sharer: ObservableObject {
    static let interval: TimeInterval = 10
    /// After a failed send, so the van is back on the map soon after signal returns.
    static let retry: TimeInterval = 3

    @Published private(set) var status: Status = .signedOut
    @Published private(set) var lastSent: Date?
    @Published private(set) var paused: Bool
    /// A position is still in the database even though sharing has stopped, usually because
    /// there is no signal to remove it with.
    @Published private(set) var leftBehind = false

    /// Set once this phone has shared, until someone signs it out.
    @Published private(set) var reminder: Reminder?

    var fix: Fix?
    var permission: Permission = .notAsked
    var precise = true

    private let config: Config
    private let account: Account
    private let database: LocationDatabase
    private let settings: UserDefaults
    private var lastAttempt: Date?
    private var lastResult: WriteResult = .saved
    private var busy = false
    private lazy var nextStop = NextStop(averages: averages, ride: settings.string(forKey: "ride"))
    private var rideSaved: Date?
    private var lastAveragesAttempt: Date?
    private var answer: NextStop.Answer?
    private var lastFollowed: Date?
    private var lastFine: Date?
    private var pausedSince: Date?

    init(config: Config, account: Account, http: HTTP, settings: UserDefaults) {
        self.config = config
        self.account = account
        self.database = LocationDatabase(config: config, http: http)
        self.settings = settings
        self.paused = settings.bool(forKey: "paused")
    }

    /// True from the moment a position is sent until it has been wiped. Kept on disk so a
    /// position left behind by a crash or a dead battery is wiped at the next launch.
    private var mustClear: Bool {
        get { settings.bool(forKey: "mustClear") }
        set { settings.set(newValue, forKey: "mustClear") }
    }

    /// What past rides have taught, kept on the phone and copied to the database.
    private var averages: String? {
        get { settings.string(forKey: "averages") }
        set { settings.set(newValue, forKey: "averages") }
    }
    private var averagesToSend: Bool {
        get { settings.bool(forKey: "averagesToSend") }
        set { settings.set(newValue, forKey: "averagesToSend") }
    }

    func setPaused(_ on: Bool, now: Date = Date()) async {
        paused = on
        settings.set(on, forKey: "paused")
        lastAttempt = nil // act on it now, not in ten seconds
        await tick(now: now)
    }

    func signIn(email: String, password: String, now: Date = Date()) async throws {
        try await account.signIn(email: email, password: password, now: now)
        lastAttempt = nil
        lastResult = .saved
        await tick(now: now)
    }

    /// Wipes the position, then signs out. Returns false, still signed in, if the wipe didn't
    /// reach the database, because after signing out this phone couldn't wipe it any more.
    func signOut() async -> Bool {
        let wasPaused = paused
        paused = true
        while busy { try? await Task.sleep(nanoseconds: 50_000_000) }
        busy = true
        if mustClear { await clear() }
        busy = false
        paused = wasPaused
        // A phone that was turned away can't have shared anything to wipe.
        guard !mustClear || lastResult == .notAllowed || !account.isSignedIn else { return false }
        account.signOut()
        settings.set(false, forKey: "hasShared")
        reminder = nil
        lastSent = nil
        status = .signedOut
        return true
    }

    /// Whether GPS should run at full accuracy right now.
    func wantsPreciseLocation(at now: Date) -> Bool {
        config.isComplete && account.isSignedIn && !paused && ServiceHours.isOpen(at: now)
    }

    /// What stops sharing right now, or nil when a position may be sent.
    private func obstacle(at now: Date) -> Status? {
        if !config.isComplete { return .notSetUp }
        if !account.isSignedIn { return .signedOut }
        if permission == .notAsked || permission == .denied { return .needsPermission(permission) }
        if !precise { return .notPrecise }
        if paused { return .paused }
        if !ServiceHours.isOpen(at: now) { return .offHours(next: ServiceHours.nextOpening(after: now)) }
        guard let fix, fix.isUsable(at: now) else { return .findingLocation }
        if !ServiceArea.contains(fix) { return .outsideArea }
        return nil
    }

    /// Keeps track of the trip from every reading, also while there's no signal to send it with.
    private func follow(now: Date) {
        guard obstacle(at: now) == nil, let fix else { return }
        if let lastFollowed, fix.time >= lastFollowed, fix.time.timeIntervalSince(lastFollowed) < 2 { return }
        lastFollowed = fix.time
        let before = answer
        answer = nextStop?.update(fix)
        // If the app is closed or the phone restarts, the ride carries on from here.
        if answer != before || rideSaved.map({ abs(fix.time.timeIntervalSince($0)) >= 10 }) ?? true, let ride = nextStop?.ride() {
            settings.set(ride, forKey: "ride")
            rideSaved = fix.time
        }
        if let nextStop, nextStop.hasNews, let text = nextStop.averages() {
            averages = text
            averagesToSend = true
        }
    }

    func tick(now: Date = Date()) async {
        follow(now: now)
        guard !busy else { return }
        busy = true
        defer {
            busy = false
            planReminder(now: now)
        }

        let stop = obstacle(at: now)
        if let stop { status = stop }
        let wait = lastResult == .failed || status == .noConnection ? Self.retry : Self.interval
        let due = lastAttempt.map { now.timeIntervalSince($0) >= wait || now < $0 } ?? true

        if stop == nil {
            guard due, let fix else { return }
            lastAttempt = now
            await share(fix, now: now)
            if status == .sharing { await shareAverages(now: now) }
        } else if mustClear, account.isSignedIn, config.isComplete, due {
            // A short GPS dropout, such as a parking garage, isn't a reason to wipe:
            // the website hides positions that stop being updated.
            if stop == .findingLocation, let lastSent, now.timeIntervalSince(lastSent) < 60 { return }
            lastAttempt = now
            await clear(now: now)
        }
        // Pause or closing time may have come while a position was on its way.
        if let late = obstacle(at: now) { status = late }
        leftBehind = mustClear && obstacle(at: now) != nil
    }

    private func planReminder(now: Date) {
        if status == .sharing, !settings.bool(forKey: "hasShared") { settings.set(true, forKey: "hasShared") }
        switch status {
        case .sharing, .outsideArea, .offHours, .paused: lastFine = now
        default: if lastFine == nil { lastFine = now } // the app just opened
        }
        pausedSince = status == .paused ? pausedSince ?? now : nil
        let next = settings.bool(forKey: "hasShared") ? Reminder(paused: status == .paused, since: pausedSince ?? lastFine ?? now, now: now) : nil
        if next != reminder { reminder = next }
    }

    private func share(_ fix: Fix, now: Date) async {
        do {
            let token = try await account.token(now: now)
            guard obstacle(at: now) == nil else { return } // paused while fetching the token
            mustClear = true
            lastResult = await database.share(fix, answer, token: token)
        } catch {
            status = (error as? AccountError) == .signedOut ? .signedOut : .noConnection
            return
        }
        if lastResult == .saved || lastResult == .failed { nextStop?.signal(lastResult == .saved, at: fix.time) }
        switch lastResult {
        case .saved: lastSent = now; status = .sharing
        case .notAllowed: status = .notAllowed
        case .tokenRejected: account.expireToken(); status = .noConnection
        case .failed: status = .noConnection
        }
    }

    /// Copies the averages to the database, a few times a day. Trouble here never stops the position.
    private func shareAverages(now: Date) async {
        let firstTime = !settings.bool(forKey: "averagesChecked")
        guard firstTime || averagesToSend else { return }
        if let last = lastAveragesAttempt, now >= last, now.timeIntervalSince(last) < 900 { return }
        lastAveragesAttempt = now
        guard let token = try? await account.token(now: now) else { return }
        if firstTime {
            // A new phone carries on from what the last one learned, instead of replacing it.
            guard let answer = await database.averages(token: token) else { return }
            // Even if it has seen a ride or two by now: weeks of rides are worth more.
            if let text = answer { averages = text; averagesToSend = false; nextStop?.relearn(from: text) }
            settings.set(true, forKey: "averagesChecked")
        }
        guard averagesToSend, let text = averages else { return }
        averagesToSend = false // anything learned while this is on its way sets it again
        if await database.share(averages: text, token: token) != .saved { averagesToSend = true }
    }

    private func clear(now: Date = Date()) async {
        guard let token = try? await account.token(now: now) else { return }
        lastResult = await database.clear(token: token)
        if lastResult == .saved { mustClear = false }
        if lastResult == .tokenRejected { account.expireToken() }
    }
}
