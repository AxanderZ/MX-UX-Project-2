import Foundation

/// When the shuttle runs, always in Concord time whatever the phone's settings say.
/// Keep in step with SCHEDULE in assets/js/schedule.js.
enum ServiceHours {
    static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "America/New_York")!
        c.locale = Locale(identifier: "en_US_POSIX")
        return c
    }()

    /// Opening and closing time on the day that contains `date`.
    static func window(on date: Date) -> (open: Date, close: Date) {
        let weekday = calendar.component(.weekday, from: date) // 1 is Sunday, 7 is Saturday
        let weekend = weekday == 1 || weekday == 7
        let open = calendar.date(bySettingHour: weekend ? 12 : 15, minute: weekend ? 30 : 45, second: 0, of: date)!
        let close = calendar.date(bySettingHour: 19, minute: 15, second: 0, of: date)!
        return (open, close)
    }

    static func isOpen(at date: Date) -> Bool {
        let (open, close) = window(on: date)
        return date >= open && date < close
    }

    /// The next time service starts, strictly after `date`.
    static func nextOpening(after date: Date) -> Date {
        let today = window(on: date).open
        if today > date { return today }
        return window(on: calendar.date(byAdding: .day, value: 1, to: date)!).open
    }
}
