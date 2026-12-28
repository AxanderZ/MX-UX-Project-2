import Foundation

enum WriteResult: Equatable { case saved, tokenRejected, notAllowed, failed }

/// Writes the single document `shuttle/current`. Each write replaces the last, so there is
/// never a trail of where the van has been.
struct LocationDatabase {
    let config: Config
    let http: HTTP

    func share(_ fix: Fix, _ stop: NextStop.Answer?, token: String) async -> WriteResult {
        var fields: [String: Any] = [
            "active": ["booleanValue": true],
            "lat": ["doubleValue": fix.latitude],
            "lng": ["doubleValue": fix.longitude],
            "accuracy": ["doubleValue": fix.accuracy],
            "recordedAt": ["timestampValue": Self.timestamp(fix.time)],
        ]
        if let speed = fix.speed { fields["speed"] = ["doubleValue": speed] }
        if let heading = fix.heading { fields["heading"] = ["doubleValue": heading] }
        if let stop {
            fields["next"] = ["integerValue": String(stop.next)]
            if let at = stop.at { fields["at"] = ["integerValue": String(at)] }
        }
        return await write(fields, token: token)
    }

    /// Replaces the position with "not sharing".
    func clear(token: String) async -> WriteResult {
        await write(["active": ["booleanValue": false]], token: token)
    }

    private func write(_ fields: [String: Any], token: String) async -> WriteResult {
        let root = "projects/\(config.projectID)/databases/(default)/documents"
        let body: [String: Any] = ["writes": [[
            "update": ["name": "\(root)/shuttle/current", "fields": fields],
            // Stamped by Google's clock, so a wrong clock on the phone can't fake freshness.
            "updateTransforms": [["fieldPath": "updatedAt", "setToServerValue": "REQUEST_TIME"]],
        ] as [String: Any]]]
        var r = URLRequest(url: URL(string: "https://firestore.googleapis.com/v1/\(root):commit")!)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (_, status) = try? await http.send(r) else { return .failed }
        switch status {
        case 200: return .saved
        case 401: return .tokenRejected
        case 403: return .notAllowed
        default: return .failed
        }
    }

    static func timestamp(_ date: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: date)
    }
}
