import Combine
import Foundation
import UserNotifications

/// Hands the Sharer's reminder to iOS, which shows it even if this app has been closed.
@MainActor
final class Reminders {
    private static let id = "not-sharing"
    private var watch: AnyCancellable?

    func follow(_ sharer: Sharer) {
        watch = sharer.$reminder.removeDuplicates().dropFirst().sink { reminder in
            let center = UNUserNotificationCenter.current()
            guard let reminder else {
                center.removePendingNotificationRequests(withIdentifiers: [Self.id])
                return
            }
            let wait = reminder.date.timeIntervalSinceNow
            guard wait > 0 else { return }
            let content = UNMutableNotificationContent()
            content.title = reminder.title
            content.body = reminder.body
            content.sound = .default
            let request = UNNotificationRequest(identifier: Self.id, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false))
            // iOS asks the first time only, which is when this phone first shares.
            center.requestAuthorization(options: [.alert, .sound]) { allowed, _ in
                if allowed { center.add(request) } // replaces the one that was waiting
            }
        }
    }
}
