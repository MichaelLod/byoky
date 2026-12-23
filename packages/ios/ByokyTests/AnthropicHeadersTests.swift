import XCTest
@testable import Byoky

final class AnthropicHeadersTests: XCTestCase {
    /// packages/core/tests/vectors/anthropic-headers.json: the headers core's
    /// `buildHeaders` sends to Anthropic.
    func testHeadersMatchTheSharedVectors() throws {
        let vectors = try XCTUnwrap(try SharedVectors.load("anthropic-headers")["headers"] as? [[String: Any]])
        XCTAssertFalse(vectors.isEmpty)
        for v in vectors {
            let name = try XCTUnwrap(v["name"] as? String)
            var request = URLRequest(url: URL(string: "https://api.anthropic.com/v1/messages")!)
            for (key, value) in try XCTUnwrap(v["headers"] as? [String: String]) {
                request.setValue(value, forHTTPHeaderField: key)
            }
            Credential.applyAuth(to: &request, providerId: "anthropic", apiKey: try XCTUnwrap(v["apiKey"] as? String))
            let actual = Dictionary(uniqueKeysWithValues: (request.allHTTPHeaderFields ?? [:]).map { ($0.key.lowercased(), $0.value) })
            XCTAssertEqual(actual, try XCTUnwrap(v["expected"] as? [String: String]), name)
        }
    }
}
