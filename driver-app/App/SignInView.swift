import SwiftUI

/// Shown once, when the tech office sets the phone up.
struct SignInView: View {
    let signIn: (String, String) async throws -> Void

    @State private var email = ""
    @State private var password = ""
    @State private var message: String?
    @State private var working = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Brand()
                Text("Set up this phone").font(.largeTitle.weight(.bold)).padding(.top, 48)
                    .accessibilityAddTraits(.isHeader)
                Text("Sign in with the shuttle’s own account, not a student or staff one. You only need to do this once.")
                    .font(.title3).foregroundColor(Color(white: 0.75)).padding(.top, 10)
                VStack(spacing: 12) {
                    field { TextField("Shuttle email", text: $email).emailEntry() }
                    field { SecureField("Password", text: $password).textContentType(.password).onSubmit(submit) }
                }
                .padding(.top, 28)
                if let message { Text(message).font(.body.weight(.medium)).padding(.top, 14) }
                Button(working ? "Signing in" : "Sign in", action: submit)
                    .buttonStyle(BigButton())
                    .disabled(working || email.isEmpty || password.isEmpty)
                    .opacity(working || email.isEmpty || password.isEmpty ? 0.5 : 1)
                    .padding(.top, 24)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 20).padding(.vertical, 22)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black.ignoresSafeArea())
        .foregroundColor(.white)
    }

    private func field<F: View>(@ViewBuilder _ content: () -> F) -> some View {
        content().textFieldStyle(.plain).font(.title3).padding(.horizontal, 18).frame(minHeight: 58)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color(white: 0.14)))
    }

    private func submit() {
        guard !working, !email.isEmpty, !password.isEmpty else { return }
        working = true
        message = nil
        Task {
            do {
                try await signIn(email.trimmingCharacters(in: .whitespaces), password)
                password = ""
            } catch AccountError.wrongPassword {
                message = "That email and password don’t match the shuttle account."
            } catch AccountError.misconfigured {
                message = "Firebase isn’t set up for this app yet. See the README."
            } catch {
                message = "Couldn’t reach Google. Check the connection and try again."
            }
            working = false
        }
    }
}

private extension View {
    func emailEntry() -> some View {
        #if os(iOS)
        return textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
        #else
        return self
        #endif
    }
}
