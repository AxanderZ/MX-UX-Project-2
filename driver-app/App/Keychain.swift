import Foundation
import Security

/// Keeps the sign-in in the Keychain. It stays on this phone (never in a backup) and can be
/// read while the phone is locked, which background sharing needs.
final class Keychain: TokenStore {
    private let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.striperide.driver",
        kSecAttrAccount as String: "refreshToken",
    ]

    var refreshToken: String? {
        get {
            var q = query
            q[kSecReturnData as String] = true
            var out: AnyObject?
            guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        }
        set {
            guard let newValue else { SecItemDelete(query as CFDictionary); return }
            let values: [String: Any] = [
                kSecValueData as String: Data(newValue.utf8),
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            ]
            if SecItemUpdate(query as CFDictionary, values as CFDictionary) == errSecItemNotFound {
                SecItemAdd(query.merging(values) { $1 } as CFDictionary, nil)
            }
        }
    }
}
