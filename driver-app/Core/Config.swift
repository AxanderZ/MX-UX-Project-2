import Foundation

/// Which Firebase project the phone reports to.
struct Config {
    var apiKey: String
    var projectID: String
    var bundleID: String

    /// `apiKey` comes from Firebase → Project settings → Your apps → iOS app (API_KEY in
    /// GoogleService-Info.plist). The website's key won't work: it only accepts the website.
    /// The key names the project and is not a password; firestore.rules decides who can write.
    static let live = Config(
        apiKey: "",
        projectID: "striperide-4f9b4",
        bundleID: "com.striperide.driver"
    )

    var isComplete: Bool { !apiKey.isEmpty && !projectID.isEmpty }
}
