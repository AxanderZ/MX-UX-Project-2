import SwiftUI

extension Color {
    static let stripeRed = Color(red: 211 / 255, green: 18 / 255, blue: 69 / 255) // #D31245
}

struct RootView: View {
    @ObservedObject var sharer: Sharer
    @ObservedObject var location: LocationSource

    var body: some View {
        Group {
            if sharer.status == .signedOut {
                SignInView { try await sharer.signIn(email: $0, password: $1) }
            } else {
                DriverView(
                    status: sharer.status, lastSent: sharer.lastSent, paused: sharer.paused,
                    leftBehind: sharer.leftBehind, onlyWhileUsing: location.permission == .whileUsing,
                    togglePause: { Task { await sharer.setPaused(!sharer.paused) } },
                    askPermission: location.askPermission,
                    signOut: sharer.signOut
                )
            }
        }
        .preferredColorScheme(.dark)
        .tint(.white)
    }
}

/// The slanted stripe from the StripeRide logo.
struct Stripe: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX + r.width * 0.69, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.minX + r.width * 0.31, y: r.maxY))
        p.closeSubpath()
        return p
    }
}

struct Brand: View {
    var body: some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Color.stripeRed)
                .frame(width: 32, height: 32)
                .overlay(Stripe().fill(.white).frame(width: 14.5, height: 18))
            Text("StripeRide Driver").font(.headline)
        }
        .accessibilityElement(children: .combine)
    }
}

struct BigButton: ButtonStyle {
    var filled = true
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.title3.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 64)
            .foregroundColor(filled ? .black : .white)
            .background(Capsule().fill(filled ? Color.white : Color(white: 0.16)))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
