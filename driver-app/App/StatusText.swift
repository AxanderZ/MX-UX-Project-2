import Foundation

/// What the screen says for each status.
struct StatusText {
    var title: String
    var detail: String

    init(_ status: Status, now: Date = Date()) {
        switch status {
        case .sharing:
            title = "Sharing location"
            detail = "Students can see where the van is."
        case .paused:
            title = "Paused"
            detail = "Students can’t see the van until you resume."
        case .offHours(let next):
            title = "Off for now"
            detail = "Sharing starts by itself \(Self.day(next, now: now)) at \(Self.time(next)). Keep the app open in the background."
        case .findingLocation:
            title = "Looking for GPS"
            detail = "This usually takes a few seconds. It works best near a window."
        case .outsideArea:
            title = "Not on the route"
            detail = "Sharing starts when the van is back between Middlesex and Concord."
        case .noConnection:
            title = "No connection"
            detail = "Sharing continues when the phone has signal again."
        case .needsPermission(.notAsked):
            title = "Allow location"
            detail = "StripeRide needs this phone’s location to show students where the van is."
        case .needsPermission:
            title = "Location is off"
            detail = "In Settings, open Location and choose Always."
        case .notPrecise:
            title = "Turn on Precise Location"
            detail = "In Settings, open Location and turn on Precise Location. The map needs it to place the van on the right street."
        case .notAllowed:
            title = "Not approved to share"
            detail = "Ask the tech office to approve this phone’s account in Firebase."
        case .signedOut:
            title = "Signed out"
            detail = "Ask the tech office to sign this phone in."
        case .notSetUp:
            title = "Setup isn’t finished"
            detail = "This copy of the app has no Firebase key. See the README."
        }
    }

    private static func format(_ date: Date, _ pattern: String) -> String {
        let f = DateFormatter()
        f.calendar = ServiceHours.calendar
        f.timeZone = ServiceHours.calendar.timeZone
        f.locale = Locale(identifier: "en_US_POSIX")
        f.amSymbol = "am"; f.pmSymbol = "pm"
        f.dateFormat = pattern
        return f.string(from: date)
    }

    static func time(_ date: Date) -> String { format(date, "h:mm a") }

    static func day(_ date: Date, now: Date) -> String {
        ServiceHours.calendar.isDate(date, inSameDayAs: now) ? "today" : "tomorrow"
    }

    static func ago(_ date: Date, now: Date) -> String {
        let s = max(0, Int(now.timeIntervalSince(date)))
        if s < 5 { return "Updated just now" }
        if s < 60 { return "Updated \(s) seconds ago" }
        if s < 3600 { return "Updated \(s / 60) min ago" }
        return "Last updated at \(time(date))"
    }
}
