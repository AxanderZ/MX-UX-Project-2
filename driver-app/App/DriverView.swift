import SwiftUI

/// The one screen the driver sees. The stripe is red while students can see the van, and gray
/// the rest of the time, so a glance is enough.
struct DriverView: View {
    let status: Status
    let lastSent: Date?
    let paused: Bool
    let leftBehind: Bool
    let onlyWhileUsing: Bool
    let togglePause: () -> Void
    let askPermission: () -> Void
    let signOut: () async -> Bool

    @State private var confirmSignOut = false
    @State private var signOutFailed = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            content(now: context.date)
        }
        .confirmationDialog("Sign this phone out?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { signOutFailed = await !signOut() } }
        } message: {
            Text("Students won’t see the van until someone signs in again with the shuttle account.")
        }
        .alert("Couldn’t sign out", isPresented: $signOutFailed) {
        } message: {
            Text("The van’s last position is still online. Connect to the internet and try again.")
        }
    }

    func content(now: Date) -> some View {
        let text = StatusText(status, now: now)
        return VStack(alignment: .leading, spacing: 0) {
            HStack {
                Brand()
                Spacer()
                Menu {
                    Button("Sign out", role: .destructive) { confirmSignOut = true }
                } label: {
                    Image(systemName: "ellipsis").font(.title3).frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .accessibilityLabel("More")
            }
            GeometryReader { box in
                Stripe()
                    .fill(status == .sharing ? Color.stripeRed : Color(white: 0.2))
                    .frame(width: box.size.height * 14.5 / 18, height: box.size.height)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .padding(.vertical, 24)
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 10) {
                Text(text.title).font(.largeTitle.weight(.bold)).accessibilityAddTraits(.isHeader)
                Text(leftBehind ? "The van’s last position is still online. It will be removed as soon as the phone has signal." : text.detail).font(.title3).foregroundColor(Color(white: 0.75))
                if let note = note(now: now) {
                    Text(note).font(.body).foregroundColor(Color(white: 0.75)).monospacedDigit()
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            button.padding(.top, 28)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 16)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black.ignoresSafeArea())
        .foregroundColor(.white)
    }

    private func note(now: Date) -> String? {
        if status == .sharing || status == .noConnection, let lastSent {
            let ago = StatusText.ago(lastSent, now: now)
            return onlyWhileUsing ? "\(ago). For steadier sharing, set Location to Always in Settings." : ago
        }
        return nil
    }

    @ViewBuilder private var button: some View {
        switch status {
        case .notSetUp:
            EmptyView()
        case .needsPermission(.notAsked):
            Button("Continue", action: askPermission).buttonStyle(BigButton())
        case .needsPermission, .notPrecise:
            Button("Open Settings", action: openSettings).buttonStyle(BigButton())
        default:
            Button(paused ? "Resume sharing" : "Pause sharing", action: togglePause)
                .buttonStyle(BigButton(filled: paused))
        }
    }

    private func openSettings() {
        #if os(iOS)
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        #endif
    }
}
