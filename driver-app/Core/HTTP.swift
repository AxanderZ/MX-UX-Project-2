import Foundation

protocol HTTP: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, Int)
}

struct LiveHTTP: HTTP {
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral // nothing cached on disk
        c.timeoutIntervalForRequest = 8
        c.timeoutIntervalForResource = 15
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }()

    func send(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await Self.session.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
}
