// A finger on the simulator's screen, for tools/ios-sim/play.cjs: swipes and taps that go through iOS
// itself, which a script in the page can't make. The launcher is up already, on the page they are for,
// and what the page did under them is read from the page (play.cjs fingers).
import XCTest

final class Fingers: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "com.recomplauncher.app")

  override func setUp() {
    continueAfterFailure = false
    app.activate()
    sleep(1)
    // The first touch of a run lands as if the screen were held upright, wherever it's meant to go:
    // this one is made for that, and play.cjs leaves it out.
    at(0.5, 0.72).press(forDuration: 0.01, thenDragTo: at(0.5, 0.6))
    sleep(1)
  }

  // A share of the screen's width and height.
  private func at(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
    app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
  }

  // Let go on the move, as a flick is.
  private func flick(_ from: XCUICoordinate, _ to: XCUICoordinate) {
    from.press(forDuration: 0.01, thenDragTo: to, withVelocity: 900, thenHoldForDuration: 0)
    usleep(1_600_000)
  }

  // Down a long page twice, back up a little, then a tap on what's in the middle.
  func testLongPage() {
    flick(at(0.5, 0.72), at(0.5, 0.36))
    flick(at(0.5, 0.72), at(0.5, 0.36))
    flick(at(0.5, 0.4), at(0.5, 0.6))
    at(0.42, 0.5).tap()
    usleep(2_500_000)
  }

  // Along a row of games, there and half way back.
  func testRow() {
    flick(at(0.7, 0.55), at(0.35, 0.55))
    flick(at(0.4, 0.55), at(0.6, 0.55))
  }
}
