import XCTest
@testable import Byoky

/// Which routed requests change between OpenAI's two chat APIs, and where they
/// go: packages/core/tests/vectors/dialects.json against the bundled mobile.js.
final class DialectTests: XCTestCase {
    private let engine = TranslationEngine.shared

    private struct Vector {
        let name, src, dst, model, url, body, sourceModel: String
        let stream: Bool
        let baseUrl, to: String?

        init(_ v: [String: Any]) throws {
            func field(_ key: String) throws -> String { try XCTUnwrap(v[key] as? String, key) }
            name = try field("name"); src = try field("src"); dst = try field("dst"); model = try field("model"); url = try field("url")
            let request = try XCTUnwrap(v["body"] as? [String: Any])
            body = String(decoding: try JSONSerialization.data(withJSONObject: request), as: UTF8.self)
            sourceModel = request["model"] as? String ?? ""
            stream = request["stream"] as? Bool ?? false
            baseUrl = v["baseUrl"] as? String
            to = v["to"] as? String
        }

        static func load(_ key: String) throws -> [Vector] {
            let vectors = try XCTUnwrap(try SharedVectors.load("dialects")[key] as? [[String: Any]])
            XCTAssertFalse(vectors.isEmpty)
            return try vectors.map(Vector.init)
        }
    }

    func testTranslatedRequests() throws {
        for v in try Vector.load("translated") {
            XCTAssertTrue(engine.needsTranslation(srcProviderId: v.src, dstProviderId: v.dst, dstModel: v.model, url: v.url, body: v.body), v.name)
            let context = try engine.buildTranslationContext(
                srcProviderId: v.src, dstProviderId: v.dst, srcModel: v.sourceModel, dstModel: v.model,
                isStreaming: v.stream, requestId: "r", body: v.body, url: v.url
            )
            XCTAssertEqual(engine.rewriteTranslatedUrl(contextJson: context, overrideBaseUrl: v.baseUrl), v.to, v.name)
            XCTAssertNoThrow(try engine.translateRequest(contextJson: context, body: v.body), v.name)
        }
    }

    func testUntranslatedRequests() throws {
        for v in try Vector.load("untranslated") {
            XCTAssertFalse(engine.needsTranslation(srcProviderId: v.src, dstProviderId: v.dst, dstModel: v.model, url: v.url, body: v.body), v.name)
            guard let to = v.to else { continue }
            XCTAssertEqual(engine.rewriteSwappedUrl(
                srcProviderId: v.src, url: v.url, dstProviderId: v.dst, model: v.model, stream: false, overrideBaseUrl: v.baseUrl
            ), to, v.name)
        }
    }
}
