import CoreLocation
import Foundation

/// Feeds GPS readings to the Sharer and keeps the app running in the background.
@MainActor
final class LocationSource: NSObject, ObservableObject {
    @Published private(set) var permission: Permission = .notAsked

    private let sharer: Sharer
    private let manager = CLLocationManager()
    private var timer: Timer?
    private var backgroundSession: AnyObject?
    private var highAccuracy: Bool?

    init(sharer: Sharer) {
        self.sharer = sharer
        super.init()
    }

    func start() {
        guard timer == nil else { return }
        manager.delegate = self
        manager.activityType = .automotiveNavigation
        manager.pausesLocationUpdatesAutomatically = false // the van waits at stops; keep going
        #if os(iOS)
        manager.showsBackgroundLocationIndicator = true // whoever holds the phone can always tell
        #endif
        readPermission()
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.beat() }
        }
    }

    func askPermission() {
        manager.requestAlwaysAuthorization()
    }

    private func beat() async {
        let now = Date()
        setAccuracy(high: sharer.wantsPreciseLocation(at: now))
        await sharer.tick(now: now)
    }

    /// Outside service hours GPS drops to a coarse, low-power setting. It isn't switched off,
    /// because iOS would then suspend the app and it couldn't start again by itself.
    private func setAccuracy(high: Bool) {
        guard high != highAccuracy else { return }
        highAccuracy = high
        manager.desiredAccuracy = high ? kCLLocationAccuracyBestForNavigation : kCLLocationAccuracyThreeKilometers
    }

    private func readPermission() {
        switch manager.authorizationStatus {
        case .notDetermined: permission = .notAsked
        case .authorizedAlways: permission = .always
        #if os(iOS)
        case .authorizedWhenInUse: permission = .whileUsing
        #endif
        default: permission = .denied
        }
        sharer.permission = permission
        sharer.precise = manager.accuracyAuthorization == .fullAccuracy

        guard permission == .always || permission == .whileUsing else {
            manager.stopUpdatingLocation()
            return
        }
        manager.allowsBackgroundLocationUpdates = true
        manager.startUpdatingLocation()
        // Lets iOS reopen the app after closing it to free memory. Needs "Always".
        if permission == .always { manager.startMonitoringSignificantLocationChanges() }
        #if os(iOS)
        if #available(iOS 17.0, *), backgroundSession == nil { backgroundSession = CLBackgroundActivitySession() }
        #endif
    }
}

// CLLocationManager calls back on the thread it was made on, which is the main one.
extension LocationSource: CLLocationManagerDelegate {
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated { readPermission() }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last else { return }
        let fix = Fix(
            latitude: l.coordinate.latitude, longitude: l.coordinate.longitude, accuracy: l.horizontalAccuracy,
            speed: l.speed >= 0 ? l.speed : nil, heading: l.course >= 0 ? l.course : nil, time: l.timestamp
        )
        MainActor.assumeIsolated {
            sharer.fix = fix
            Task { await beat() }
        }
    }

    // Short GPS failures fix themselves; the Sharer shows "Looking for GPS" meanwhile.
    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}
