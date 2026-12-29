import Foundation
import Testing
@testable import DriverCore

final class FakeStore: TokenStore { var refreshToken: String? }

/// Stands in for Google: answers sign-in and refresh, and records every database write.
final class FakeGoogle: HTTP, @unchecked Sendable {
    var writes: [[String: Any]] = []
    var requests: [URLRequest] = []
    var writeStatus = 200
    var authStatus = 200
    var authError = ""
    var offline = false
    var averages: String?
    var averagesStatus = 404
    var averagesWrites = 0
    var refuseAverages = false
    var oldRules = false // published before `likely` existed
    var duringAuth: (() async -> Void)?

    func send(_ r: URLRequest) async throws -> (Data, Int) {
        requests.append(r)
        if offline { throw URLError(.notConnectedToInternet) }
        let host = r.url!.host!
        if host.hasPrefix("firestore") {
            guard let sent = r.httpBody else { // reading the averages
                if averagesStatus != 200 { return (Data(), averagesStatus) }
                return (try JSONSerialization.data(withJSONObject: ["fields": ["model": ["stringValue": averages!]]]), 200)
            }
            let body = try JSONSerialization.jsonObject(with: sent) as! [String: Any]
            let write = (body["writes"] as! [[String: Any]])[0]["update"] as! [String: Any]
            if (write["name"] as! String).hasSuffix("/averages") {
                if refuseAverages { return (Data(), 403) }
                averages = ((write["fields"] as! [String: Any])["model"] as! [String: String])["stringValue"]
                averagesWrites += 1
                return (Data(), 200)
            }
            if oldRules, (write["fields"] as! [String: Any])["likely"] != nil { return (Data(), 403) }
            if writeStatus == 200 { writes.append((body["writes"] as! [[String: Any]])[0]) }
            return (Data(), writeStatus)
        }
        await duringAuth?()
        if authStatus != 200 {
            return (try JSONSerialization.data(withJSONObject: ["error": ["message": authError]]), authStatus)
        }
        let json = host.hasPrefix("identity")
            ? ["idToken": "id1", "refreshToken": "r1", "expiresIn": "3600"]
            : ["id_token": "id2", "refresh_token": "r2", "expires_in": "3600"]
        return (try JSONSerialization.data(withJSONObject: json), 200)
    }

    /// The fields now in the database.
    var stored: [String: Any]? { (writes.last?["update"] as? [String: Any])?["fields"] as? [String: Any] }
    var active: Bool? { (stored?["active"] as? [String: Any])?["booleanValue"] as? Bool }
}

func at(_ s: String) -> Date {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "America/New_York"); f.dateFormat = "yyyy-MM-dd HH:mm:ss"
    return f.date(from: s)!
}

func fix(_ t: Date, lat: Double = 42.4585, lng: Double = -71.354, accuracy: Double = 8) -> Fix {
    Fix(latitude: lat, longitude: lng, accuracy: accuracy, speed: 9, heading: 180, time: t)
}

@MainActor
struct Rig {
    let google = FakeGoogle(), store = FakeStore(), settings: UserDefaults, sharer: Sharer, account: Account
    init(signedIn: Bool = true, key: String = "k", settings: UserDefaults? = nil) {
        let config = Config(apiKey: key, projectID: "p", bundleID: "b")
        self.settings = settings ?? UserDefaults(suiteName: UUID().uuidString)!
        if signedIn { store.refreshToken = "r0" }
        account = Account(config: config, http: google, store: store)
        sharer = Sharer(config: config, account: account, http: google, settings: self.settings)
        sharer.permission = .always
    }
    func tick(_ t: Date, _ f: Fix? = nil) async { sharer.fix = f ?? fix(t); await sharer.tick(now: t) }
}

let monday = at("2027-01-04 16:00:00")

@Suite struct Hours {
    @Test(arguments: [
        ("2027-01-04 15:44:59", false), ("2027-01-04 15:45:00", true), ("2027-01-04 19:14:59", true), ("2027-01-04 19:15:00", false),
        ("2027-01-08 12:30:00", false), ("2027-01-09 12:29:59", false), ("2027-01-09 12:30:00", true), ("2027-01-10 19:14:00", true),
        ("2027-07-05 15:45:00", true), ("2027-07-05 15:44:00", false), // summer time
        ("2027-03-14 12:30:00", true), ("2027-11-07 12:29:00", false), // days the clocks change
    ]) func open(_ t: String, _ expected: Bool) { #expect(ServiceHours.isOpen(at: at(t)) == expected) }

    @Test func next() {
        #expect(ServiceHours.nextOpening(after: at("2027-01-04 09:00:00")) == at("2027-01-04 15:45:00"))
        #expect(ServiceHours.nextOpening(after: at("2027-01-08 20:00:00")) == at("2027-01-09 12:30:00"))
        #expect(ServiceHours.nextOpening(after: at("2027-01-10 20:00:00")) == at("2027-01-11 15:45:00"))
        #expect(ServiceHours.nextOpening(after: at("2027-03-13 20:00:00")) == at("2027-03-14 12:30:00"))
    }
}

@Suite @MainActor struct Sharing {
    @Test func sendsThenWaitsTenSeconds() async {
        let r = Rig()
        await r.tick(monday); await r.tick(monday + 2); await r.tick(monday + 9)
        #expect(r.google.writes.count == 1 && r.sharer.status == .sharing)
        await r.tick(monday + 10)
        #expect(r.google.writes.count == 2)
    }

    @Test func requestIsWhatFirestoreExpects() async {
        let r = Rig(); await r.tick(monday)
        let req = r.google.requests.last { $0.httpBody != nil }!
        #expect(req.url!.absoluteString == "https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents:commit")
        #expect(req.value(forHTTPHeaderField: "Authorization") == "Bearer id2")
        #expect((r.google.writes[0]["update"] as! [String: Any])["name"] as? String == "projects/p/databases/(default)/documents/shuttle/current")
        #expect(Set(r.google.stored!.keys) == ["active", "lat", "lng", "accuracy", "recordedAt", "speed", "heading", "next", "likely"])
        #expect((r.google.stored!["recordedAt"] as! [String: String])["timestampValue"] == "2027-01-04T21:00:00.000Z")
        #expect(r.google.requests.allSatisfy { !$0.url!.absoluteString.contains("key=") })
    }

    @Test func nothingWithoutAccountKeyOrPermission() async {
        for r in [Rig(signedIn: false), Rig(key: "")] { await r.tick(monday); #expect(r.google.requests.isEmpty) }
        for p in [Permission.notAsked, .denied] { let r = Rig(); r.sharer.permission = p; await r.tick(monday); #expect(r.google.requests.isEmpty) }
        let r = Rig(); r.sharer.precise = false; await r.tick(monday); #expect(r.google.requests.isEmpty && r.sharer.status == .notPrecise)
    }

    @Test func nothingFromBadReadings() async {
        for f in [fix(monday - 31), fix(monday, accuracy: 101), fix(monday, accuracy: -1), fix(monday, lat: 42.36, lng: -71.06), fix(monday, lat: 0, lng: 0)] {
            let r = Rig(); await r.tick(monday, f); #expect(r.google.writes.isEmpty)
        }
        for f in [fix(monday, lat: 42.50013, lng: -71.37185), fix(monday, lat: 42.45605, lng: -71.35124)] { // ends of the route
            let r = Rig(); await r.tick(monday, f); #expect(r.google.writes.count == 1)
        }
    }

    @Test func closingTimeWipesThePosition() async {
        let r = Rig(); await r.tick(at("2027-01-04 19:14:55")); #expect(r.google.active == true)
        await r.tick(at("2027-01-04 19:15:05"))
        #expect(r.google.active == false && Set(r.google.stored!.keys) == ["active"])
        for s in stride(from: 10.0, to: 7200, by: 60) { await r.tick(at("2027-01-04 19:15:05") + s) }
        #expect(r.google.writes.count == 2) // silent all evening
        #expect(r.sharer.status == .offHours(next: at("2027-01-05 15:45:00")))
    }

    @Test func pauseWipesAtOnceAndLasts() async {
        let r = Rig(); await r.tick(monday); await r.sharer.setPaused(true, now: monday + 1)
        #expect(r.google.active == false && r.sharer.status == .paused && !r.sharer.leftBehind)
        let again = Rig(settings: r.settings); await again.tick(monday + 60)
        #expect(again.google.writes.isEmpty && again.sharer.paused) // still paused after a relaunch
        await r.sharer.setPaused(false, now: monday + 3); #expect(r.google.active == true)
    }

    @Test func leavingTheAreaWipes() async {
        let r = Rig(); await r.tick(monday); await r.tick(monday + 10, fix(monday + 10, lat: 42.36))
        #expect(r.google.active == false && r.sharer.status == .outsideArea)
    }

    @Test func pausedWithoutSignalKeepsTrying() async {
        let r = Rig(); await r.tick(monday)
        r.google.offline = true; await r.sharer.setPaused(true, now: monday + 1)
        #expect(r.google.active == true && r.sharer.leftBehind)
        r.google.offline = false; await r.tick(monday + 12)
        #expect(r.google.active == false && !r.sharer.leftBehind)
    }

    @Test func crashLeavesNothingBehind() async {
        let r = Rig(); await r.tick(monday) // app dies here
        let next = Rig(settings: r.settings); await next.tick(at("2027-01-04 22:00:00"))
        #expect(next.google.active == false)
    }

    @Test func shortGPSDropoutDoesNotWipe() async {
        let r = Rig(); await r.tick(monday); let old = fix(monday)
        await r.tick(monday + 40, old); #expect(r.google.writes.count == 1 && r.sharer.status == .findingLocation)
        await r.tick(monday + 70, old); #expect(r.google.active == false)
    }

    @Test func pauseWhileSigningInStopsTheSend() async {
        let r = Rig(); r.google.duringAuth = { await r.sharer.setPaused(true, now: monday) }
        await r.tick(monday)
        #expect(r.google.writes.isEmpty && r.sharer.status == .paused)
    }

    @Test func recoversFromNoSignalAndOldToken() async {
        let r = Rig(); r.google.offline = true; await r.tick(monday); #expect(r.sharer.status == .noConnection)
        r.google.offline = false; r.google.writeStatus = 401; await r.tick(monday + 10); #expect(r.sharer.status == .noConnection)
        r.google.writeStatus = 200; await r.tick(monday + 20); #expect(r.sharer.status == .sharing)
        #expect(r.google.requests.filter { $0.url!.host!.hasPrefix("securetoken") }.count == 3)
        r.google.writeStatus = 403; await r.tick(monday + 30); #expect(r.sharer.status == .notAllowed)
    }
}

/// Replays trips recorded from the website's simulator (tests/make-trips.mjs).
@Suite @MainActor struct NextStops {
    struct Trip: Decodable { let name: String; let expected: String; let readings: [[Double?]] }
    static let trips: [Trip] = {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("trips.json")
        return try! JSONDecoder().decode([Trip].self, from: Data(contentsOf: url))
    }()
    static func fix(_ r: [Double?], from start: Date) -> Fix {
        Fix(latitude: r[1]!, longitude: r[2]!, accuracy: 6, speed: r[3]!, heading: r[4], time: start + r[0]!)
    }

    @Test(arguments: 0..<4) func sameAnswersAsTheWebsite(_ i: Int) throws {
        let trip = Self.trips[i], logic = try #require(NextStop())
        var said: [String] = []
        for r in trip.readings {
            let a = try #require(logic.update(Self.fix(r, from: monday)))
            let key = a.at.map { "at \($0)" } ?? "to \(a.next)"
            if said.last != key { said.append(key) }
        }
        #expect(said.joined(separator: ", ") == trip.expected, "\(trip.name)")
    }

    /// Loses signal for three minutes while the van drives past Stop 1.
    @Test func noticesASkippedStopWithoutSignal() async throws {
        let trip = try #require(Self.trips.first { $0.name == "skip1" }), r = Rig()
        let back = 480.0
        for x in trip.readings where x[0]! <= back {
            let t = monday + x[0]!
            r.google.offline = x[0]! >= 300 && x[0]! < back
            await r.tick(t, Self.fix(x, from: monday))
            if x[0]! == 290 { #expect((r.google.stored?["next"] as? [String: String])?["integerValue"] == "1") }
        }
        // The first reading after signal returns goes out at once, with the right stop.
        #expect((r.google.stored?["next"] as? [String: String])?["integerValue"] == "2")
        #expect(r.sharer.lastSent == monday + back)
    }

    /// Drives the usual loop and returns the rig, `start` seconds into Monday afternoon.
    func drive(_ r: Rig, from start: Double = 0) async throws {
        let trip = try #require(Self.trips.first { $0.name == "usual" })
        for x in trip.readings { await r.tick(monday + start + x[0]!, Self.fix(x, from: monday + start)) }
    }

    @Test func learnsFromARideAndSharesOnlyAverages() async throws {
        let r = Rig()
        try await drive(r)
        let kept = try #require(r.settings.string(forKey: "averages"))
        #expect(kept.contains("Lowell Road|to town") && kept.contains("weekday-early"))
        #expect(!kept.contains("2027") && !kept.contains("42.4"))
        try await drive(r, from: 1200) // the upload waits 15 minutes between tries
        let shared = try #require(r.google.averages)
        #expect(shared.contains("Lowell Road|to town") && r.google.averagesWrites <= 3)
        #expect(r.sharer.status == .sharing)
    }

    @Test(arguments: ["usual", "skip1", "skip2"]) func restartingMidRideForgetsNothing(_ name: String) async throws {
        let trip = try #require(Self.trips.first { $0.name == name })
        let whole = try #require(NextStop())
        for cut in stride(from: 100.0, to: trip.readings.last![0]! - 100, by: 240) {
            let whole = cut == 100 ? whole : try #require(NextStop())
            var r = Rig()
            for x in trip.readings {
                let t = monday + x[0]!, f = Self.fix(x, from: monday), truth = whole.update(f)
                if x[0]! == cut { r = Rig(settings: r.settings) } // the app starts again
                if x[0]! >= cut, x[0]! < cut + 40 { continue }
                await r.tick(t, f)
                if x[0]! > cut + 100, x[0]!.truncatingRemainder(dividingBy: 10) == 0, let sent = r.google.stored?["next"] as? [String: String] {
                    let said = sent["integerValue"], now = truth.map { String($0.next) }
                    if r.google.writes.count > 0, (r.google.stored!["recordedAt"] as! [String: String])["timestampValue"] == LocationDatabase.timestamp(t) { #expect(said == now) }
                }
            }
        }
    }

    @Test func oldRulesStillGetThePosition() async {
        let r = Rig(); r.google.oldRules = true
        await r.tick(monday)
        #expect(r.sharer.status == .sharing && r.google.stored?["next"] != nil && r.google.stored?["likely"] == nil)
    }

    @Test func aNewPhoneCarriesOn() async throws {
        let old = Rig(); try await drive(old); let known = try #require(old.settings.string(forKey: "averages"))
        let new = Rig(); new.google.averages = known; new.google.averagesStatus = 200
        await new.tick(monday)
        #expect(new.settings.string(forKey: "averages") == known && new.google.averagesWrites == 0)
    }

    @Test func aNewPhoneWithBadSignalStillKeepsTheOldAverages() async throws {
        let old = Rig(); try await drive(old); let known = try #require(old.settings.string(forKey: "averages"))
        let new = Rig(); new.google.averages = known; new.google.averagesStatus = 500 // the first look fails
        try await drive(new)
        new.google.averagesStatus = 200
        await new.tick(monday + 2400)
        #expect(new.google.averages == known && new.settings.string(forKey: "averages") == known)
    }

    @Test func troubleWithAveragesNeverStopsThePosition() async throws {
        let r = Rig(); r.google.averagesStatus = 403; r.google.refuseAverages = true
        try await drive(r)
        #expect(r.sharer.status == .sharing && r.google.averages == nil && r.google.active == true)
        #expect(r.google.requests.filter { $0.httpBody == nil }.count <= 2)
    }

    @Test func triesAgainSoonAfterAFailedSend() async {
        let r = Rig(); r.google.offline = true; await r.tick(monday); r.google.offline = false
        await r.tick(monday + 2); #expect(r.google.writes.isEmpty)
        await r.tick(monday + 3); #expect(r.google.writes.count == 1)
        await r.tick(monday + 6); #expect(r.google.writes.count == 1)
    }
}

@Suite @MainActor struct SigningIn {
    @Test func storesOnlyTheToken() async throws {
        let r = Rig(signedIn: false); r.sharer.fix = fix(monday)
        try await r.sharer.signIn(email: "a@b.c", password: "pw", now: monday)
        #expect(r.store.refreshToken == "r1" && r.google.active == true)
    }

    @Test(arguments: [(400, "INVALID_LOGIN_CREDENTIALS", AccountError.wrongPassword), (400, "OPERATION_NOT_ALLOWED", .misconfigured),
                      (403, "Requests from this ios client are blocked.", .misconfigured), (503, "", .unavailable), (400, "TOO_MANY_ATTEMPTS_TRY_LATER : x", .unavailable)])
    func explainsFailures(_ status: Int, _ message: String, _ expected: AccountError) async {
        let r = Rig(signedIn: false); r.google.authStatus = status; r.google.authError = message
        await #expect(throws: expected) { try await r.sharer.signIn(email: "a", password: "b", now: monday) }
        #expect(!r.account.isSignedIn)
    }

    @Test func disabledAccountSignsOutButServerTroubleDoesNot() async {
        let r = Rig(); r.google.authStatus = 500; await r.tick(monday); #expect(r.account.isSignedIn)
        r.google.authStatus = 400; r.google.authError = "USER_DISABLED"; await r.tick(monday + 10)
        #expect(!r.account.isSignedIn && r.sharer.status == .signedOut && r.google.writes.isEmpty)
    }

    @Test func signOutWipesFirst() async {
        let now = Date(), r = Rig(settings: nil)
        r.settings.set(true, forKey: "mustClear") // a position is online
        r.google.offline = true; #expect(await r.sharer.signOut() == false); #expect(r.account.isSignedIn)
        r.google.offline = false; #expect(await r.sharer.signOut()); #expect(r.google.active == false && !r.account.isSignedIn)
        await r.tick(now); #expect(r.sharer.status == .signedOut)
    }
}

@Suite @MainActor struct Alerts {
    @Test func movesAheadWhileSharing() async {
        let r = Rig(); #expect(r.sharer.reminder == nil)
        await r.tick(monday); #expect(r.sharer.reminder?.date == monday + 600)
        await r.tick(monday + 300); #expect(r.sharer.reminder?.date == monday + 900)
    }

    @Test func goesOffTenMinutesAfterSharingStops() async {
        // No signal, location turned off, or no GPS: the time stays put, once per interruption.
        for stop: (Rig) -> Void in [{ $0.google.offline = true }, { $0.sharer.permission = .denied }, { $0.sharer.precise = false }] {
            let r = Rig(); await r.tick(monday); stop(r)
            for s in stride(from: 10.0, through: 600, by: 10) {
                await r.tick(monday + s); #expect(r.sharer.reminder?.date == monday + 600)
            }
            await r.tick(monday + 900); #expect(r.sharer.reminder?.date == at("2027-01-05 15:55:00"))
        }
    }

    @Test func startsOverWhenSharingWorksAgain() async {
        let r = Rig(); await r.tick(monday); r.google.offline = true; await r.tick(monday + 400)
        r.google.offline = false; await r.tick(monday + 480); #expect(r.sharer.reminder?.date == monday + 1080)
    }

    @Test func leavesOneForTheNextService() async {
        let r = Rig(); await r.tick(at("2027-01-08 19:10:00")) // Friday; ten minutes later is past closing
        #expect(r.sharer.reminder?.date == at("2027-01-09 12:40:00"))
        await r.tick(at("2027-01-08 22:00:00")); #expect(r.sharer.reminder?.date == at("2027-01-09 12:40:00"))
        await r.tick(at("2027-01-09 12:29:58")); #expect(r.sharer.reminder?.date == at("2027-01-09 12:40:00"))
    }

    @Test func aPauseIsRememberedForHalfAnHour() async {
        let r = Rig(); await r.tick(monday); await r.sharer.setPaused(true, now: monday + 60)
        await r.tick(monday + 1200); #expect(r.sharer.reminder?.date == monday + 1860 && r.sharer.reminder?.title == "Sharing is still paused")
        await r.sharer.setPaused(false, now: monday + 1260) // no fresh GPS yet, and it may never come
        #expect(r.sharer.reminder?.date == monday + 1800)
        await r.tick(monday + 1270); #expect(r.sharer.reminder?.date == monday + 1920)
    }

    @Test func anErrandOutsideTheAreaIsFine() async {
        let r = Rig(); await r.tick(monday)
        for s in stride(from: 60.0, through: 1800, by: 60) { await r.tick(monday + s, fix(monday + s, lat: 42.36)) }
        #expect(r.sharer.reminder?.date == monday + 2400)
    }

    @Test func noneBeforeFirstUseOrAfterSigningOut() async {
        let new = Rig(); new.google.offline = true; await new.tick(monday); #expect(new.sharer.reminder == nil)
        let r = Rig(); await r.tick(monday); #expect(await r.sharer.signOut()); #expect(r.sharer.reminder == nil)
        await r.tick(monday + 10); #expect(r.sharer.reminder == nil)
        let again = Rig(settings: Rig().settings); await again.tick(monday); #expect(again.sharer.reminder != nil)
        let reopened = Rig(settings: again.settings); reopened.google.offline = true
        await reopened.tick(monday + 60); #expect(reopened.sharer.reminder?.date == monday + 660)
    }
}
