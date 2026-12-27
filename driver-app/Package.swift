// swift-tools-version: 5.9
// Only for running the tests on a Mac without Xcode: `swift test`.
// The iPhone app itself is built from StripeRideDriver.xcodeproj.
import PackageDescription

let package = Package(
    name: "DriverCore",
    platforms: [.macOS(.v13), .iOS(.v16)],
    targets: [
        .target(name: "DriverCore", path: "Core"),
        .testTarget(name: "DriverCoreTests", dependencies: ["DriverCore"], path: "Tests/DriverCoreTests"),
    ]
)
