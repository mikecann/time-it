import XCTest
@testable import TimeItCore

final class DurationParsingTests: XCTestCase {
    func testClockFormats() {
        XCTAssertEqual(parseDuration("16:47:23"), 16 * 3600 + 47 * 60 + 23)
        XCTAssertEqual(parseDuration("3:00"), 3 * 3600)
        XCTAssertEqual(parseDuration(" 0:45 "), 45 * 60)
        XCTAssertEqual(parseDuration("25:00:00"), 25 * 3600)
    }

    func testDecimalHoursAndUnits() {
        XCTAssertEqual(parseDuration("3"), 3 * 3600)
        XCTAssertEqual(parseDuration("1.5"), 5400)
        XCTAssertEqual(parseDuration("1h 30m"), 5400)
        XCTAssertEqual(parseDuration("2H15M10S"), 2 * 3600 + 15 * 60 + 10)
        XCTAssertEqual(parseDuration("45m"), 45 * 60)
    }

    // A pasted ID or timestamp in a duration field was saved, then crashed
    // Time It on every launch.
    func testRefusesDurationsTooLongToBeReal() {
        XCTAssertEqual(parseDuration("10000"), 36_000_000)
        XCTAssertEqual(parseDuration("10000:00"), 36_000_000)
        for text in ["1865432109876543210", "10001", "1e16", "inf", "999999999999999999999h", "10000:00:01"] {
            XCTAssertNil(parseDuration(text), text)
        }
    }

    func testHugeClockDurationDoesNotOverflow() {
        XCTAssertNil(parseDuration("3000000000000000:00"))
    }

    func testHugeDurationsShowWithoutCrashing() {
        XCTAssertEqual(durationText(1e20), "99999:59:59")
        XCTAssertEqual(durationText(.infinity), "99999:59:59")
        XCTAssertEqual(durationText(.nan), "00:00:00")
        XCTAssertEqual(durationText(-5), "00:00:00")
        XCTAssertEqual(durationText(3723), "01:02:03")
    }

    func testRejectsNonsense() {
        for text in ["", "abc", "1:60", "1:2:3:4", "-1", "1:-5", "10x", "1h 30", ":"] {
            XCTAssertNil(parseDuration(text), text)
        }
    }
}
