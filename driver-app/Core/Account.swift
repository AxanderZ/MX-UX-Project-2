import Foundation

/// Where the sign-in is kept between launches (the Keychain on the phone).
protocol TokenStore: AnyObject {
    var refreshToken: String? { get set }
}

enum AccountError: Error, Equatable {
    case wrongPassword      // the email and password didn't match
    case signedOut          // no sign-in, or Firebase ended it
    case unavailable        // no signal or a server problem; worth trying again
    case misconfigured      // API key or sign-in method isn't set up
}

/// The phone's own Firebase account. The password is typed once and never stored.
@MainActor
final class Account {
    private let config: Config
    private let http: HTTP
    private let store: TokenStore
    private var idToken: (value: String, expires: Date)?

    init(config: Config, http: HTTP, store: TokenStore) {
        self.config = config
        self.http = http
        self.store = store
    }

    var isSignedIn: Bool { store.refreshToken != nil }

    func signIn(email: String, password: String, now: Date = Date()) async throws {
        let url = URL(string: "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword")!
        let body = try JSONSerialization.data(withJSONObject: [
            "email": email, "password": password, "returnSecureToken": true,
        ] as [String: Any])
        let json = try await post(url, type: "application/json", body: body, signingIn: true)
        try save(json, id: "idToken", refresh: "refreshToken", expires: "expiresIn", now: now)
    }

    func signOut() {
        store.refreshToken = nil
        idToken = nil
    }

    /// Drops the short-lived token so the next request gets a new one.
    func expireToken() { idToken = nil }

    /// A token that is good for at least another minute.
    func token(now: Date = Date()) async throws -> String {
        if let t = idToken, t.expires.timeIntervalSince(now) > 60 { return t.value }
        guard let refresh = store.refreshToken else { throw AccountError.signedOut }
        let url = URL(string: "https://securetoken.googleapis.com/v1/token")!
        var form = URLComponents()
        form.queryItems = [
            URLQueryItem(name: "grant_type", value: "refresh_token"),
            URLQueryItem(name: "refresh_token", value: refresh),
        ]
        let body = Data((form.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B").utf8)
        do {
            let json = try await post(url, type: "application/x-www-form-urlencoded", body: body, signingIn: false)
            // Someone may have pressed Sign out while this was in flight.
            guard store.refreshToken != nil else { throw AccountError.signedOut }
            try save(json, id: "id_token", refresh: "refresh_token", expires: "expires_in", now: now)
        } catch AccountError.signedOut {
            signOut()
            throw AccountError.signedOut
        }
        return idToken!.value
    }

    private func save(_ json: [String: Any], id: String, refresh: String, expires: String, now: Date) throws {
        guard let token = json[id] as? String, let next = json[refresh] as? String else { throw AccountError.unavailable }
        let seconds = (json[expires] as? String).flatMap(Double.init) ?? 3600
        store.refreshToken = next
        idToken = (token, now.addingTimeInterval(seconds))
    }

    private func post(_ url: URL, type: String, body: Data, signingIn: Bool) async throws -> [String: Any] {
        var r = URLRequest(url: url)
        r.httpMethod = "POST"
        r.httpBody = body
        r.setValue(type, forHTTPHeaderField: "Content-Type")
        r.setValue(config.apiKey, forHTTPHeaderField: "X-Goog-Api-Key")
        r.setValue(config.bundleID, forHTTPHeaderField: "X-Ios-Bundle-Identifier")
        guard let (data, status) = try? await http.send(r) else { throw AccountError.unavailable }
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if status == 200 { return json }
        let message = (json["error"] as? [String: Any])?["message"] as? String ?? ""
        throw Self.reason(message, status: status, signingIn: signingIn)
    }

    private static func reason(_ message: String, status: Int, signingIn: Bool) -> AccountError {
        let ended = ["TOKEN_EXPIRED", "USER_DISABLED", "USER_NOT_FOUND", "INVALID_REFRESH_TOKEN"]
        if !signingIn, ended.contains(where: message.hasPrefix) { return .signedOut }
        let wrong = ["INVALID_LOGIN_CREDENTIALS", "INVALID_PASSWORD", "EMAIL_NOT_FOUND", "INVALID_EMAIL", "USER_DISABLED", "MISSING_PASSWORD"]
        if signingIn, wrong.contains(where: message.hasPrefix) { return .wrongPassword }
        if message.hasPrefix("TOO_MANY_ATTEMPTS") { return .unavailable }
        return (400..<500).contains(status) && status != 429 ? .misconfigured : .unavailable
    }
}
