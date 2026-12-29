import Foundation
import JavaScriptCore

/// Works out which stop the van is going to, including when it skips one, and learns from each
/// ride how long roads and stops take.
///
/// It runs the website's own files (Core/Shared, copied by sync.sh) instead of a second version
/// written in Swift, so the phone and the website can't disagree.
final class NextStop {
    struct Answer: Equatable {
        var next: Int   // 0 Curtis Center, 1 Stop 1, 2 Stop 2
        var at: Int?    // the stop it's standing at, if any
        /// The next stop is only the best guess: the driving doesn't fit it, or the ride's start wasn't seen.
        var likely = false
    }

    private let context: JSContext
    private let step: JSValue
    private var last: Date?
    /// Something was learned since `averages()` was last asked for.
    private(set) var hasNews = false

    /// Nil if the files are missing or broken. Sharing works without it: the website then
    /// works out the next stop by itself.
    /// `averages` is what was learned before, from `averages()`, and `ride` the ride before a
    /// restart, from `ride()`.
    init?(averages: String? = nil, ride: String? = nil) {
        guard let context = JSContext(), let roads = Self.file("roads.js.txt"), let trip = Self.file("trip.js.txt"),
              let learn = Self.file("learn.js.txt"),
              let data = Self.file("roads.json") else { return nil }
        self.context = context
        context.setObject(data, forKeyedSubscript: "data" as NSString)
        context.setObject(ride ?? "", forKeyedSubscript: "ride" as NSString)
        context.setObject(averages ?? "", forKeyedSubscript: "saved" as NSString)
        func contents(_ source: String, _ name: String) -> String {
            "(function () {\n\(source.replacingOccurrences(of: "export function", with: "function"))\nreturn \(name); })()"
        }
        let step = context.evaluateScript("""
        (function () {
          const roads = \(contents(roads, "createRoads"))(JSON.parse(data)), createTrip = \(contents(trip, "createTrip")),
            createLearner = \(contents(learn, "createLearner"));
          let trip = createTrip(roads, ride), learner = createLearner(roads, saved);
          relearn = (text) => { learner = createLearner(roads, text); };
          signal = (ok, ms) => { learner.signal(ok, ms); };
          averages = () => learner.save();
          saveRide = () => trip.save();
          return function (lat, lng, speed, heading, accuracy, ms, fresh) {
            if (fresh) trip = createTrip(roads);
            const a = trip.update({ lat, lng, speed, heading: heading < 0 ? null : heading, accuracy }, ms);
            learner.follow(trip.place, a.at, ms);
            return [a.next, a.at === null ? -1 : a.at, learner.news ? 1 : 0, a.likely ? 1 : 0];
          };
        })()
        """)
        guard let step, step.isObject, context.exception == nil else { return nil }
        self.step = step
    }

    /// Takes one GPS reading. After a long break it starts over instead of trusting old news.
    func update(_ fix: Fix) -> Answer? {
        let fresh = last.map { fix.time.timeIntervalSince($0) > 600 || fix.time < $0 } ?? false
        last = fix.time
        context.exception = nil
        let result = step.call(withArguments: [
            fix.latitude, fix.longitude, fix.speed ?? 0, fix.heading ?? -1, fix.accuracy,
            fix.time.timeIntervalSince1970 * 1000, fresh,
        ])
        guard context.exception == nil, let pair = result?.toArray() as? [Int], pair.count == 4, (0...2).contains(pair[0]) else { return nil }
        hasNews = pair[2] == 1
        return Answer(next: pair[0], at: pair[1] < 0 ? nil : pair[1], likely: pair[3] == 1)
    }

    /// The ride so far, as text, to carry on after a restart. It holds no position.
    func ride() -> String? {
        context.objectForKeyedSubscript("saveRide")?.call(withArguments: [])?.toString()
    }

    /// Everything learned so far, as text. Averages only: no dates and no places the van was.
    func averages() -> String? {
        hasNews = false
        return context.objectForKeyedSubscript("averages")?.call(withArguments: [])?.toString()
    }

    /// Carries on from averages kept elsewhere, for a new phone.
    func relearn(from averages: String) {
        context.objectForKeyedSubscript("relearn")?.call(withArguments: [averages])
    }

    /// Notes whether a position got through, to learn where there's no signal.
    func signal(_ gotThrough: Bool, at time: Date) {
        context.objectForKeyedSubscript("signal")?.call(withArguments: [gotThrough, time.timeIntervalSince1970 * 1000])
    }

    static func file(_ name: String) -> String? {
        #if SWIFT_PACKAGE
        let url = Bundle.module.url(forResource: name, withExtension: nil, subdirectory: "Shared")
        #else
        let url = Bundle.main.url(forResource: name, withExtension: nil)
        #endif
        return url.flatMap { try? String(contentsOf: $0, encoding: .utf8) }
    }
}
