import Foundation

/// One GPS reading.
struct Fix: Equatable {
    var latitude: Double
    var longitude: Double
    var accuracy: Double      // meters; negative means invalid
    var speed: Double?        // meters per second
    var heading: Double?      // degrees clockwise from north
    var time: Date

    static let maxAge: TimeInterval = 30
    static let maxInaccuracy: Double = 100

    func isUsable(at now: Date) -> Bool {
        accuracy >= 0 && accuracy <= Self.maxInaccuracy && abs(now.timeIntervalSince(time)) <= Self.maxAge
    }
}

/// The part of Concord the shuttle drives in: the route from Middlesex to Thoreau Street plus
/// about 1.5 km on every side. A phone taken home, or on a trip, shares nothing.
enum ServiceArea {
    static let latitude = 42.442...42.514
    static let longitude = -71.390 ... -71.333

    static func contains(_ fix: Fix) -> Bool {
        latitude.contains(fix.latitude) && longitude.contains(fix.longitude)
    }
}
