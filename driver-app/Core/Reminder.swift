import Foundation

/// The notification left waiting on the phone in case the van drops off the map.
///
/// While sharing works, its time keeps moving ahead, so it never appears. If sharing stops for any
/// reason, even because iOS closed the app, nothing moves it any more and it goes off.
struct Reminder: Equatable {
    static let patience: TimeInterval = 10 * 60 // longer than the weak signal on Lowell Road lasts
    static let pausePatience: TimeInterval = 30 * 60

    var date: Date
    var title: String
    var body: String

    /// `since` is when sharing last worked, or when it was paused.
    init(paused: Bool, since: Date, now: Date) {
        let wait = paused ? Self.pausePatience : Self.patience
        let (open, close) = ServiceHours.window(on: now)
        var due = max(since, open).addingTimeInterval(wait)
        // One notice per interruption, and none after closing: the next is for the next service.
        if due >= close || due < now.addingTimeInterval(-60) {
            due = ServiceHours.nextOpening(after: max(now, open)).addingTimeInterval(wait)
        }
        // Whole minutes, so it's moved once a minute and not with every position.
        date = Date(timeIntervalSince1970: (due.timeIntervalSince1970 / 60).rounded(.up) * 60)
        title = paused ? "Sharing is still paused" : "The van isn’t on the map"
        body = paused ? "Students can’t see the van. Open StripeRide Driver to resume." : "When it’s safe, open StripeRide Driver to see why."
    }
}
