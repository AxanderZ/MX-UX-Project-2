import SwiftUI

@main
struct StripeRideDriverApp: App {
    private let model: AppModel

    init() {
        // Started here rather than from a view: iOS can relaunch the app in the background,
        // where no screen is ever shown.
        model = AppModel.shared
        model.start()
    }

    var body: some Scene {
        WindowGroup {
            #if DEBUG
            if let screen = ProcessInfo.processInfo.environment["PREVIEW_SCREEN"] {
                PreviewScreen(name: screen)
            } else {
                RootView(sharer: model.sharer, location: model.location)
            }
            #else
            RootView(sharer: model.sharer, location: model.location)
            #endif
        }
    }
}

@MainActor
final class AppModel {
    static let shared = AppModel()
    let sharer: Sharer
    let location: LocationSource
    private let reminders = Reminders()

    private init() {
        let http = LiveHTTP()
        let account = Account(config: .live, http: http, store: Keychain())
        sharer = Sharer(config: .live, account: account, http: http, settings: .standard)
        location = LocationSource(sharer: sharer)
    }

    func start() {
        reminders.follow(sharer)
        location.start()
    }
}

#if DEBUG
/// Shows one screen with made-up data so the test build can photograph it. Not in release builds.
private struct PreviewScreen: View {
    let name: String

    var body: some View {
        Group {
            switch name {
            case "sharing": driver(.sharing)
            case "paused": driver(.paused, paused: true)
            case "offhours": driver(.offHours(next: ServiceHours.nextOpening(after: Date())))
            default: SignInView { _, _ in throw AccountError.unavailable }
            }
        }
        .preferredColorScheme(.dark)
        .tint(.white)
    }

    private func driver(_ status: Status, paused: Bool = false) -> DriverView {
        DriverView(status: status, lastSent: Date(), paused: paused, leftBehind: false, onlyWhileUsing: false,
                   togglePause: {}, askPermission: {}, signOut: { true })
    }
}
#endif
