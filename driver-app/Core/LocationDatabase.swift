import Foundation

enum WriteResult: Equatable { case saved, tokenRejected, notAllowed, failed }

/// Writes the document `shuttle/current`, and the averages next to it. Each write replaces the last, so there is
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
            if stop.likely { fields["likely"] = ["booleanValue": true] }
        }
        let result = await write(fields, token: token)
        // Rules published before `likely` existed refuse it. The position matters more.
        guard result == .notAllowed, fields.removeValue(forKey: "likely") != nil else { return result }
        return await write(fields, token: token)
    }

    /// Stores what was learned from past rides, next to the position.
    func share(averages: String, token: String) async -> WriteResult {
        await write(["model": ["stringValue": averages]], to: "averages", token: token)
    }

    /// The averages in the database. `.some(nil)` means there are none; nil means no answer.
    func averages(token: String) async -> String?? {
        let root = "projects/\(config.projectID)/databases/(default)/documents"
        var r = URLRequest(url: URL(string: "https://firestore.googleapis.com/v1/\(root)/shuttle/averages")!)
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let (data, status) = try? await http.send(r) else { return nil }
        if status == 404 { return .some(nil) }
        guard status == 200, let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let fields = json["fields"] as? [String: Any], let model = fields["model"] as? [String: Any],
              let text = model["stringValue"] as? String else { return nil }
        return text
    }

    /// Replaces the position with "not sharing".
    func clear(token: String) async -> WriteResult {
        await write(["active": ["booleanValue": false]], token: token)
    }

    private func write(_ fields: [String: Any], to document: String = "current", token: String) async -> WriteResult {
        let root = "projects/\(config.projectID)/databases/(default)/documents"
        let body: [String: Any] = ["writes": [[
            "update": ["name": "\(root)/shuttle/\(document)", "fields": fields],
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
