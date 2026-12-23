// The launcher's native iPhone frame: everything around the page that has to be iOS's own.
//
// The tab bar is iOS's (`UITabBar`), so an app built with the iOS 26 tools or newer gets Liquid
// Glass on iOS 26 and up, and the system's usual bar on older versions. The page under it stays the
// launcher's: it says which tabs to show (`tabs`), which one is on (`select`) and when the bar steps
// aside (`show`), and hears a tap as `window.iosFrameTab(key)`.
//
// The page itself is held like an app's screen and not like a website: no bounce, no pinch, no
// previews, no swiping back, and the launcher's own dark colour behind it from the first frame.
//
// The rest are things only iOS can do for the page: its haptics (`haptic`), handing a link to
// another app (`open`), opening a game's app (`launch`, with `signer` for the ids it can have),
// turning the screen (`orient`), the status bar and bar colours (`look`), the clipboard (`clip`),
// the share sheet (`share`), what the device is (`device`) and the keyboard (`keyboard`). What iOS
// tells the page, each only when the page
// has the function: `window.iosFrameTab(key)`, `window.iosFrameRoom(height)`,
// `window.iosKeyboard(height)` and `window.iosResumed()`.
//
// Every command reads its arguments where it is called (a queue of the plugin system's own) and
// does its work on the main thread, where UIKit lives.

import CoreMotion
import Tauri
import UIKit
import WebKit

struct FrameTab: Decodable {
  let key: String
  let title: String
  // An SF Symbol's name, or several with commas between: the first one this iOS has.
  let icon: String
  let badge: String?
}

struct TabsArgs: Decodable {
  let tabs: [FrameTab]
  let selected: String?
  // The colour of the tab that's on ("#RRGGBB"), given with the tabs so the bar is never made
  // without it.
  let tint: String?
}

struct SelectArgs: Decodable {
  let key: String
}

struct ShowArgs: Decodable {
  let visible: Bool
}

struct HapticArgs: Decodable {
  let kind: String
}

struct OpenArgs: Decodable {
  let url: String
}

// The ids the app to open can have on this iPhone, tried in this order.
struct LaunchArgs: Decodable {
  let bundles: [String]
}

// The launcher's id as it is built (tauri.conf.json), before a store signs it.
struct SignerArgs: Decodable {
  let base: String
}

struct OrientArgs: Decodable {
  let mode: String
  // false: iOS's clock goes and its Home bar dims (Big Picture). Left out, they stay.
  let bars: Bool?
}

// Colours are "#RRGGBB". One left out stays as it was.
struct LookArgs: Decodable {
  let light: Bool
  let tint: String?
  let back: String?
}

struct ClipArgs: Decodable {
  let text: String
}

struct KeyboardArgs: Decodable {
  let page: Bool
}

// Words, a link, or both.
struct ShareArgs: Decodable {
  let text: String?
  let url: String?
}

// How much of the screen's bottom the bar covers, the Home indicator's strip included, in points
// (the page's CSS pixels), so the page can leave room. 0 while the bar is away.
struct BarRoom: Encodable {
  let height: Double
  // The colour the page gave for the tab that's on ("#RRGGBB"), "" before it has given one.
  var tint = ""
}

struct Opened: Encodable {
  let ok: Bool
}

// `bundle`: the id that opened, "" when none did.
struct Launched: Encodable {
  let ok: Bool
  let bundle: String
}

// The teams this copy of the launcher was signed by, none when iOS doesn't show any.
struct Signer: Encodable {
  let teams: [String]
}

// The room the clock, the camera and the Home bar take at each edge of the screen, in points.
struct Edges: Encodable, Equatable {
  let top: Double
  let left: Double
  let bottom: Double
  let right: Double
}

// "iOS 27.2" and "iPhone17,3": the system as iOS names it and the model as Apple numbers it.
struct Device: Encodable {
  let system: String
  let model: String
}

struct Heat: Encodable {
  let heat: String
  let low: Bool
  // The most pictures a second the screen shows.
  let screen: Int
}

// The bar says when its size changed without anyone asking (the phone turned, an iPad's window was
// resized), so the page can be told its new room.
final class FrameBar: UITabBar {
  var resized: (() -> Void)?
  private var last = CGSize.zero

  override func layoutSubviews() {
    super.layoutSubviews()
    if bounds.size == last { return }
    last = bounds.size
    resized?()
  }
}

// A see-through view the size of the page, which iOS tells when the screen's safe area or size
// changes (the phone turned, the clock's bar went or came back, a call's bar). The page's own way
// of reading the safe area can be a step behind at those moments, so it is told from here.
final class EdgeWatch: UIView {
  var changed: (() -> Void)?

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    changed?()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    changed?()
  }
}

class FramePlugin: Plugin, UITabBarDelegate, UIScrollViewDelegate {
  // The launcher's boot colour (#0B1220: `--bg` in ui/app.css, the window's colour in
  // tauri.conf.json and the launch screen's), behind the page until the page says otherwise.
  private var back = UIColor(red: 11 / 255, green: 18 / 255, blue: 32 / 255, alpha: 1)
  // The launcher is dark unless the player picked its light theme (`look`).
  private var style = UIUserInterfaceStyle.dark
  private var tint: UIColor?
  private var tintHex = ""

  private var bar: FrameBar?
  private weak var web: WKWebView?
  // The tabs as the page last gave them, and what the ones in the bar were made from.
  private var list: [FrameTab] = []
  private var drawn: [String] = []
  private var keys: [String] { list.map { $0.key } }
  // Whether the page wants the bar, also before there is one. Not until it says so: the bar is made
  // while the start-up screen is still up, and would show over it for a moment.
  private var shown = false
  // The room last given to the page, so it's told only of a change.
  private var told = -1.0

  // The launcher's mark over the page, exactly as the launch screen shows it, until the page has
  // drawn its own start-up screen (`ready`): the app is never a bare colour while it loads.
  private var splash: UIView?
  // The edges last given to the page, so it's told only of a change.
  private var edgesTold: Edges?
  // Big Picture: no clock over it, and the Home bar dimmed.
  private var immersive = false
  private var barsHidden: Bool?

  // Kept sideways after a game (backSideways), and how the page has asked for the screen meanwhile.
  private var held = false
  private var asked = "any"
  private lazy var motion = CMMotionManager()

  private var watching = false
  // False until the app's first screen is up: opening the app isn't coming back to it.
  private var live = false
  // The page lifts its own fields above the keyboard, so iOS doesn't push the page up as well.
  private var pagePins = false
  private var covered: CGFloat = 0

  // Made once and kept warm: a generator made for each tap answers late.
  private lazy var tap = UIImpactFeedbackGenerator(style: .light)
  private lazy var thud = UIImpactFeedbackGenerator(style: .medium)
  private lazy var pick = UISelectionFeedbackGenerator()
  private lazy var result = UINotificationFeedbackGenerator()

  override func load(webview: WKWebView) {
    if Thread.isMainThread {
      settle(webview)
    } else {
      DispatchQueue.main.async { self.settle(webview) }
    }
  }

  // MARK: The page

  // The web view draws what the page moves itself, and the first pictures of everything else that
  // moves, 60 times a second, on a screen that does 120 too, unless this setting of its own is off.
  // Apple has no public name for it, so each step asks whether it's there: where it isn't, the page
  // stays at 60. iOS still slows it down by itself in Low Power Mode and with Limit Frame Rate on.
  private func fullSpeed(_ webview: WKWebView) {
    let preferences = webview.configuration.preferences
    let all = NSSelectorFromString("_features"), set = NSSelectorFromString("_setEnabled:forFeature:")
    guard WKPreferences.responds(to: all), preferences.responds(to: set),
      let features = (WKPreferences.self as AnyObject).perform(all)?.takeUnretainedValue() as? [NSObject],
      let near60 = features.first(where: { $0.value(forKey: "key") as? String == "PreferPageRenderingUpdatesNear60FPSEnabled" })
    else {
      return
    }
    typealias Setter = @convention(c) (NSObject, Selector, Bool, NSObject) -> Void
    unsafeBitCast(preferences.method(for: set), to: Setter.self)(preferences, set, false, near60)
    // The page was told the screen's speed when the web view was made, as 60: it's told again.
    let tell = NSSelectorFromString("_updateForScreen:")
    for part in webview.scrollView.subviews where part.responds(to: tell) {
      part.perform(tell, with: webview.window?.screen ?? UIScreen.main)
    }
  }

  private func settle(_ webview: WKWebView) {
    web = webview
    let scroll = webview.scrollView
    // The page fills the screen and scrolls inside itself, so the web view never moves it: no
    // rubber band, no room added for the notch (the page reads the safe area itself), no zoom.
    scroll.bounces = false
    scroll.alwaysBounceVertical = false
    scroll.alwaysBounceHorizontal = false
    scroll.bouncesZoom = false
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.pinchGestureRecognizer?.isEnabled = false
    scroll.delegate = self
    webview.allowsLinkPreview = false
    webview.allowsBackForwardNavigationGestures = false
    fullSpeed(webview)
    // Safari on a Mac can open the page's inspector, in every build.
    if #available(iOS 16.4, *) {
      webview.isInspectable = true
    }
    // Nothing of the web view's own shows before the page has drawn: only the colour behind it.
    webview.isOpaque = false
    backSideways()
    cover(webview)
    let edge = EdgeWatch(frame: webview.bounds)
    edge.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    edge.isUserInteractionEnabled = false
    edge.backgroundColor = .clear
    edge.changed = { [weak self] in
      // After this pass of layout, not inside it.
      DispatchQueue.main.async { self?.edgesChanged() }
    }
    webview.insertSubview(edge, at: 0)
    dress()
    watch()
    tap.prepare()
    focus()
  }

  // MARK: Back from a game

  // iOS opens an app upright on a phone whose rotation is locked, also while its player holds it
  // sideways, as they did for the game a moment ago. The launcher comes back the way the game was
  // (RLGuest.m `way`), and is let go of once the phone itself is held upright.
  private func backSideways() {
    guard UIDevice.current.userInterfaceIdiom == .phone,
      let game = NSDictionary(contentsOfFile: NSHomeDirectory() + "/Library/rl-session.plist"),
      let way = UIInterfaceOrientation(rawValue: game["way"] as? Int ?? 0), way.isLandscape,
      Date().timeIntervalSince1970 - (game["last"] as? Double ?? 0) < 60
    else { return }
    held = true
    NSLog("[RL] back from a game, sideways")
    // The game's own side first, so the picture isn't upside down for whoever holds the phone. The
    // window may not be in its scene yet, so once more when it is.
    turn(asked, onto: way)
    DispatchQueue.main.async { if self.held { self.turn(self.asked, onto: way) } }
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { if self.held { self.turn(self.asked) } }
    if !motion.isAccelerometerAvailable { return }
    motion.accelerometerUpdateInterval = 0.2
    var upright = 0
    motion.startAccelerometerUpdates(to: .main) { [weak self] now, _ in
      guard let pull = now?.acceleration else { return }
      upright = abs(pull.y) > 0.7 && abs(pull.x) < 0.4 ? upright + 1 : 0
      if upright >= 3 { self?.letGo() }
    }
  }

  private func letGo() {
    guard held else { return }
    held = false
    motion.stopAccelerometerUpdates()
    turn(asked)
  }

  // MARK: The start

  // The mark is the launch screen's: the same picture, the same size, in the middle of the screen.
  private func cover(_ webview: WKWebView) {
    let view = UIView(frame: webview.bounds)
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.backgroundColor = back
    if let image = UIImage(named: "LaunchMark") {
      let mark = UIImageView(image: image)
      mark.contentMode = .scaleAspectFit
      mark.frame = CGRect(x: 0, y: 0, width: 112, height: 112)
      mark.center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
      mark.autoresizingMask = [
        .flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin,
      ]
      view.addSubview(mark)
    }
    webview.addSubview(view)
    splash = view
    // A page that never says it's ready is shown all the same, whatever state it's in.
    DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in self?.uncover() }
  }

  private func uncover() {
    guard let view = splash else { return }
    splash = nil
    UIView.animate(
      withDuration: 0.2, animations: { view.alpha = 0 }, completion: { _ in view.removeFromSuperview() })
  }

  // The page's start-up screen is drawn, with its mark where this one is.
  @objc public func ready(_ invoke: Invoke) throws {
    DispatchQueue.main.async {
      self.uncover()
      invoke.resolve()
    }
  }

  // MARK: The edges

  private func edgesNow() -> Edges {
    guard let web = web else { return Edges(top: 0, left: 0, bottom: 0, right: 0) }
    let e = web.safeAreaInsets
    let size = web.bounds.size
    let phone = UIDevice.current.userInterfaceIdiom == .phone
    // An iPhone turned sideways by the app (Big Picture) while it's held upright can still be given
    // the upright edges: the camera's room at the top of a wide screen and none at its sides. The
    // camera is at a side then, and iOS keeps both sides clear by its size and the Home bar's
    // strip at the bottom, so that is what the page is told.
    if phone && size.width > size.height && e.top > 24 && e.left == 0 && e.right == 0 {
      let side = Double(e.top)
      return Edges(top: 0, left: side, bottom: Double(min(e.bottom, 21)), right: side)
    }
    return Edges(top: Double(e.top), left: Double(e.left), bottom: Double(e.bottom), right: Double(e.right))
  }

  private func edgesChanged() {
    chrome()
    let now = edgesNow()
    if now == edgesTold { return }
    edgesTold = now
    say("window.iosSafe && window.iosSafe({top:\(now.top),left:\(now.left),bottom:\(now.bottom),right:\(now.right)})")
  }

  @objc public func edges(_ invoke: Invoke) throws {
    DispatchQueue.main.async {
      let now = self.edgesNow()
      self.edgesTold = now
      invoke.resolve(now)
    }
  }

  // iOS's clock and Home bar. An iPhone held sideways has no clock, as in iOS's own apps (the
  // window library's controller would keep it); Big Picture has none either way up.
  private func chrome() {
    guard let root = manager.viewController else { return }
    let size = root.view.bounds.size
    let phone = UIDevice.current.userInterfaceIdiom == .phone
    let hide = immersive || (phone && size.width > size.height)
    if hide == barsHidden { return }
    barsHidden = hide
    flag(root, "setPrefersStatusBarHidden:", hide)
    flag(root, "setPrefersHomeIndicatorAutoHidden:", immersive)
  }

  // The window's controller is the window library's (tao), which keeps these in properties of its
  // own. Swift can't see them, so their setters are called by name.
  private func flag(_ root: UIViewController, _ name: String, _ on: Bool) {
    let setter = NSSelectorFromString(name)
    guard root.responds(to: setter), let imp = root.method(for: setter) else { return }
    typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
    unsafeBitCast(imp, to: Setter.self)(root, setter, on)
  }

  // A game controller's buttons reach the page only while the web view is the one iOS sends keys
  // to, which it isn't by itself until the first touch.
  private func focus() {
    guard let web = web, web.window != nil, !web.isFirstResponder else { return }
    _ = web.becomeFirstResponder()
  }

  // The colours around the page, the look iOS draws its own parts in (status bar, tab bar,
  // keyboard) and the tab bar's colour for the tab that's on.
  private func dress() {
    if let web = web {
      web.backgroundColor = back
      web.scrollView.backgroundColor = back
      if #available(iOS 15.0, *) {
        web.underPageBackgroundColor = back
      }
    }
    bar?.tintColor = tint
    if let bar = bar { fill(bar) }
    guard let root = manager.viewController else { return }
    root.view.backgroundColor = back
    root.view.window?.backgroundColor = back
    root.overrideUserInterfaceStyle = style
    root.view.window?.overrideUserInterfaceStyle = style
    // The window's tint as well as the bar's: a Liquid Glass bar colours the tab that's on from
    // what it inherits, and comes out system blue with only its own set.
    if let tint = tint {
      root.view.window?.tintColor = tint
    }
    root.setNeedsStatusBarAppearanceUpdate()
  }

  private func watch() {
    if watching { return }
    watching = true
    let center = NotificationCenter.default
    live = UIApplication.shared.applicationState == .active
    center.addObserver(
      self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    center.addObserver(
      self, selector: #selector(keyboardMoved(_:)), name: UIResponder.keyboardWillChangeFrameNotification,
      object: nil)
    center.addObserver(
      self, selector: #selector(keyboardGone), name: UIResponder.keyboardDidHideNotification, object: nil)
  }

  private func say(_ js: String) {
    web?.evaluateJavaScript(js, completionHandler: nil)
  }

  // Back from another app, the lock screen or the app switcher. A page's timers stop while the app
  // is away, so this is where it catches up.
  @objc private func becameActive() {
    focus()
    if !live {
      live = true
      return
    }
    say("window.iosResumed && window.iosResumed()")
  }

  // WebKit turns pinching back on when a page loads; this is where a pinch would start.
  func scrollViewWillBeginZooming(_ scrollView: UIScrollView, with view: UIView?) {
    scrollView.pinchGestureRecognizer?.isEnabled = false
  }

  // MARK: The keyboard

  // How much of the page's bottom the keyboard covers, told to the page on every change.
  @objc private func keyboardMoved(_ note: Notification) {
    guard let view = manager.viewController?.view, let screen = view.window?.screen,
      let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
    else { return }
    let top = view.convert(end, from: screen.coordinateSpace).minY
    let now = max(0, view.bounds.maxY - top)
    if now == covered { return }
    covered = now
    say("window.iosKeyboard && window.iosKeyboard(\(Double(now)))")
  }

  // iOS slides a page up to show the field being typed in, and can leave it there once the
  // keyboard is gone. A page that has nothing to scroll belongs at the top.
  @objc private func keyboardGone() {
    guard let scroll = web?.scrollView else { return }
    if scroll.contentOffset != .zero && scroll.contentSize.height <= scroll.bounds.height + 1 {
      scroll.setContentOffset(.zero, animated: true)
    }
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if pagePins && covered > 0 && scrollView.contentOffset != .zero {
      scrollView.contentOffset = .zero
    }
  }

  @objc public func keyboard(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(KeyboardArgs.self)
    DispatchQueue.main.async {
      self.pagePins = args.page
      invoke.resolve()
    }
  }

  // MARK: The tab bar

  private func room() -> BarRoom {
    guard shown, let bar = bar else { return BarRoom(height: 0) }
    bar.superview?.layoutIfNeeded()
    return BarRoom(height: Double(bar.bounds.height))
  }

  // The answer to a command: the page now knows this room.
  private func answer() -> BarRoom {
    let now = room()
    told = now.height
    return now
  }

  private func roomChanged() {
    let now = room().height
    if now == told { return }
    told = now
    say("window.iosFrameRoom && window.iosFrameRoom(\(now))")
  }

  // The bar, made once, across the bottom of the window and under the Home indicator.
  private func made() -> FrameBar? {
    if let bar = bar { return bar }
    guard let view = manager.viewController?.view ?? web?.superview else { return nil }
    let bar = FrameBar()
    bar.delegate = self
    bar.tintColor = tint
    bar.resized = { [weak self] in
      // After this pass of layout, not inside it.
      DispatchQueue.main.async { self?.roomChanged() }
    }
    plain(bar)
    bar.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(bar)
    NSLayoutConstraint.activate([
      bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      bar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    self.bar = bar
    place(bar, animated: false)
    return bar
  }

  // Liquid Glass is left exactly as iOS makes it: a bar whose appearance was set comes out flat.
  // Only an app built with the iOS 26 tools gets it, which is what the compiler's version says.
  // The bar before it, standing on its own with no scrolling list to watch, would draw with no
  // background at all, so there it always keeps its usual one.
  private func plain(_ bar: UITabBar) {
    #if compiler(>=6.2)
      if #available(iOS 26.0, *) { return }
    #endif
    if #available(iOS 15.0, *) {
      bar.scrollEdgeAppearance = bar.standardAppearance
    }
  }

  // Slides the bar off the bottom of the screen or back, as iOS's own bars leave and come back.
  private func place(_ bar: UITabBar, animated: Bool) {
    let on = shown
    bar.superview?.layoutIfNeeded()
    let away = CGAffineTransform(translationX: 0, y: bar.bounds.height)
    let move = {
      bar.alpha = on ? 1 : 0
      bar.transform = on ? .identity : away
    }
    if !animated || bar.window == nil {
      move()
      bar.isHidden = !on
      return
    }
    if on && bar.isHidden {
      bar.alpha = 0
      bar.transform = away
      bar.isHidden = false
    }
    UIView.animate(
      withDuration: 0.35, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0,
      options: [.beginFromCurrentState, .allowUserInteraction], animations: move,
      completion: { _ in
        // Asked back while it was leaving: it stays.
        if !self.shown { bar.isHidden = true }
      })
  }

  // The first of the names this iOS has a symbol for. An older iOS may have only the outline of a
  // filled one; when it has neither, a dot, so a tab is never a word alone.
  private func symbol(_ names: String) -> UIImage? {
    let list = names.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
    for name in list {
      if let image = UIImage(systemName: name) { return image }
    }
    for name in list where name.hasSuffix(".fill") {
      if let image = UIImage(systemName: String(name.dropLast(5))) { return image }
    }
    return UIImage(systemName: "circle.fill")
  }

  // A tab, with the launcher's colour for when it's on. Said on each tab itself: a Liquid Glass bar
  // leaves the bar's own tint aside and comes out system blue, and setting the bar's appearance
  // would take its glass away.
  private func item(_ tab: FrameTab, _ tag: Int) -> UITabBarItem {
    let item = UITabBarItem(title: tab.title, image: symbol(tab.icon), tag: tag)
    guard let tint = tint, let image = item.image else { return item }
    item.selectedImage = image.withTintColor(tint, renderingMode: .alwaysOriginal)
    item.setTitleTextAttributes([.foregroundColor: tint], for: .selected)
    return item
  }

  // The bar's tabs, made anew when a name, a picture or the launcher's colour changed: on iOS 26 a
  // tab given another picture while it's in the bar loses its name until it's next opened. A badge
  // changes where it is, so nothing blinks.
  private func fill(_ bar: UITabBar) {
    let look = list.map { "\($0.key)\n\($0.title)\n\($0.icon)" } + [tintHex]
    if look != drawn {
      drawn = look
      let on = bar.selectedItem?.tag
      bar.setItems(list.enumerated().map { (i, tab) in item(tab, i) }, animated: false)
      bar.selectedItem = bar.items?.first { $0.tag == on }
    }
    for (item, tab) in zip(bar.items ?? [], list) {
      item.badgeValue = (tab.badge ?? "").isEmpty ? nil : tab.badge
    }
  }

  @objc public func tabs(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(TabsArgs.self)
    DispatchQueue.main.async {
      self.colourIn(args.tint)
      guard let bar = self.made() else {
        invoke.reject("The window isn't up yet.")
        return
      }
      // Read before the tabs change: the one that was on stays on when the page doesn't name one.
      let before = bar.selectedItem.flatMap { self.keys.indices.contains($0.tag) ? self.keys[$0.tag] : nil }
      self.list = args.tabs
      self.dress()
      let on = (args.selected ?? before).flatMap { self.keys.firstIndex(of: $0) }
      bar.selectedItem = on.flatMap { bar.items?[$0] }
      invoke.resolve(self.answer())
    }
  }

  @objc public func select(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SelectArgs.self)
    DispatchQueue.main.async {
      if let bar = self.bar, let i = self.keys.firstIndex(of: args.key), let items = bar.items, i < items.count {
        bar.selectedItem = items[i]
      }
      invoke.resolve()
    }
  }

  // The bar's room as it is, for a look that changes nothing.
  @objc public func room(_ invoke: Invoke) throws {
    DispatchQueue.main.async {
      var now = self.room()
      now.tint = self.tintHex
      invoke.resolve(now)
    }
  }

  @objc public func show(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ShowArgs.self)
    DispatchQueue.main.async {
      if args.visible != self.shown {
        self.shown = args.visible
        if let bar = self.bar {
          self.place(bar, animated: true)
        }
      }
      invoke.resolve(self.answer())
    }
  }

  // A tap on a tab. The page moves to it and plays its own tap, under its Haptics switch.
  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard keys.indices.contains(item.tag) else { return }
    // The key is one the page gave; written as a JSON string all the same.
    guard let data = try? JSONEncoder().encode([keys[item.tag]]), let arr = String(data: data, encoding: .utf8)
    else { return }
    say("window.iosFrameTab && window.iosFrameTab(\(arr)[0])")
  }

  // MARK: What only iOS can do for the page

  @objc public func haptic(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(HapticArgs.self)
    DispatchQueue.main.async {
      switch args.kind {
      case "ok":
        self.result.notificationOccurred(.success)
        self.result.prepare()
      case "err":
        self.result.notificationOccurred(.error)
        self.result.prepare()
      case "pick":
        self.pick.selectionChanged()
        self.pick.prepare()
      case "heavy":
        self.thud.impactOccurred()
        self.thud.prepare()
      default:
        self.tap.impactOccurred()
        self.tap.prepare()
      }
    }
    // Nothing to wait for: the page isn't kept until the tap has played.
    invoke.resolve()
  }

  // Hands a link to the app that takes it (AltStore, SideStore, Safari). `ok` is false when no app
  // on this iPhone does.
  @objc public func open(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OpenArgs.self)
    guard let url = URL(string: args.url) else {
      invoke.resolve(Opened(ok: false))
      return
    }
    DispatchQueue.main.async {
      UIApplication.shared.open(url, options: [:]) { ok in
        invoke.resolve(Opened(ok: ok))
      }
    }
  }

  // MARK: Opening a game

  // Asks iOS to open the app with this id. iOS has no public way to open an app by its id, so its
  // own workspace is asked by name: a version of iOS without it, or one that won't do it for the
  // launcher, answers false and nothing else happens. Fine for an app that's only ever sideloaded.
  private static func openApp(_ bundle: String) -> Bool {
    guard let space = objc_getClass("LSApplicationWorkspace") as? NSObject else { return false }
    let shared = NSSelectorFromString("defaultWorkspace")
    guard space.responds(to: shared) else { return false }
    guard let workspace = space.perform(shared)?.takeUnretainedValue() as? NSObject else {
      return false
    }
    let open = NSSelectorFromString("openApplicationWithBundleID:")
    guard workspace.responds(to: open), let method = workspace.method(for: open) else {
      return false
    }
    // Called as the C function it is: its answer is a plain yes or no, which `perform` can't read.
    typealias OpenApp = @convention(c) (AnyObject, Selector, NSString) -> Bool
    let call = unsafeBitCast(method, to: OpenApp.self)
    return call(workspace, open, bundle as NSString)
  }

  // Opens the first of these apps that iOS opens. iOS never says whether an app is installed, so
  // `ok` false means only that none of them opened.
  @objc public func launch(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(LaunchArgs.self)
    DispatchQueue.main.async {
      let opened = args.bundles.first(where: { FramePlugin.openApp($0) }) ?? ""
      invoke.resolve(Launched(ok: !opened.isEmpty, bundle: opened))
    }
  }

  // A team's id is letters and digits only: anything else isn't one.
  private static func isTeam(_ text: String) -> Bool {
    if text.isEmpty { return false }
    return text.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
  }

  // The teams in the profile the app was signed with (embedded.mobileprovision in the app itself).
  // The file is a signed envelope around a property list, which is read from its first tag to its
  // last. An app from the App Store or a simulator has no such file.
  private static func profileTeams() -> [String] {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision") else {
      return []
    }
    guard let data = try? Data(contentsOf: url) else { return [] }
    guard let start = data.range(of: Data("<?xml".utf8)) else { return [] }
    guard let end = data.range(of: Data("</plist>".utf8), options: .backwards) else { return [] }
    if end.upperBound <= start.lowerBound { return [] }
    let list = data.subdata(in: start.lowerBound..<end.upperBound)
    let read = try? PropertyListSerialization.propertyList(from: list, options: [], format: nil)
    guard let profile = read as? [String: Any] else { return [] }
    let teams = profile["TeamIdentifier"] as? [String] ?? []
    let prefixes = profile["ApplicationIdentifierPrefix"] as? [String] ?? []
    return teams + prefixes
  }

  // The teams this copy of the launcher was signed by. AltStore and SideStore install an app as
  // "<its id>.<team>", the launcher too, and sign the games with the same account: so the team at
  // the end of the launcher's own id, and the ones in its profile, say what a game's id ends in.
  @objc public func signer(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SignerArgs.self)
    var found: [String] = []
    let own = Bundle.main.bundleIdentifier ?? ""
    let lead = args.base + "."
    if !args.base.isEmpty, own.hasPrefix(lead) { found.append(String(own.dropFirst(lead.count))) }
    found.append(contentsOf: FramePlugin.profileTeams())
    var teams: [String] = []
    for team in found where FramePlugin.isTeam(team) && !teams.contains(team) {
      teams.append(team)
    }
    invoke.resolve(Signer(teams: teams))
  }

  // Which ways the screen may turn: "landscape" (Big Picture), "portrait", or "any" for all the
  // ways the app allows (Info.plist). The screen turns at once when it's held another way.
  @objc public func orient(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OrientArgs.self)
    DispatchQueue.main.async {
      if let bars = args.bars {
        self.immersive = !bars
        self.barsHidden = nil
        self.chrome()
      }
      self.turn(args.mode)
      invoke.resolve()
    }
  }

  private func turn(_ mode: String, onto side: UIInterfaceOrientation? = nil) {
    asked = mode
    let mode = held && mode == "any" ? "landscape" : mode
    guard let root = manager.viewController else { return }
    let pad = UIDevice.current.userInterfaceIdiom == .pad
    var mask: UIInterfaceOrientationMask
    switch mode {
    case "landscape": mask = .landscape
    case "portrait": mask = pad ? [.portrait, .portraitUpsideDown] : .portrait
    default: mask = pad ? .all : .allButUpsideDown
    }
    if let side = side { mask = UIInterfaceOrientationMask(rawValue: 1 << UInt(side.rawValue)) }
    // The window's controller is the window library's (tao), which keeps the ways it may turn in a
    // property of its own. Swift can't see that property, so its setter is called by name.
    let setter = Selector(("setSupportedInterfaceOrientations:"))
    guard root.responds(to: setter), let imp = root.method(for: setter) else { return }
    typealias Setter = @convention(c) (AnyObject, Selector, UInt) -> Void
    unsafeBitCast(imp, to: Setter.self)(root, setter, mask.rawValue)
    let scene = root.view.window?.windowScene
    if #available(iOS 16.0, *) {
      root.setNeedsUpdateOfSupportedInterfaceOrientations()
      scene?.requestGeometryUpdate(UIWindowScene.GeometryPreferences.iOS(interfaceOrientations: mask))
      return
    }
    // Before iOS 16 the screen only follows the phone, so the phone is said to be held that way.
    guard mode == "landscape" || mode == "portrait", let now = scene?.interfaceOrientation else { return }
    if mask.contains(UIInterfaceOrientationMask(rawValue: 1 << UInt(now.rawValue))) { return }
    let to: UIInterfaceOrientation = mode == "landscape" ? .landscapeRight : .portrait
    UIDevice.current.setValue(to.rawValue, forKey: "orientation")
    UIViewController.attemptRotationToDeviceOrientation()
  }

  private func colour(_ hex: String?) -> UIColor? {
    guard let hex = hex, hex.count == 7, hex.hasPrefix("#"), let n = UInt32(hex.dropFirst(), radix: 16) else {
      return nil
    }
    return UIColor(
      red: CGFloat((n >> 16) & 0xff) / 255, green: CGFloat((n >> 8) & 0xff) / 255, blue: CGFloat(n & 0xff) / 255,
      alpha: 1)
  }

  private func colourIn(_ hex: String?) {
    guard let tint = colour(hex) else { return }
    self.tint = tint
    tintHex = hex ?? ""
    // Bars made from here on start with it too.
    UITabBar.appearance().tintColor = tint
  }

  // The launcher's theme, for the parts iOS draws: `light` for dark words in the status bar and a
  // light bar and keyboard, `tint` for the tab that's on, `back` for the colour behind the page.
  @objc public func look(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(LookArgs.self)
    DispatchQueue.main.async {
      self.style = args.light ? .light : .dark
      self.colourIn(args.tint)
      self.back = self.colour(args.back) ?? self.back
      self.dress()
      invoke.resolve()
    }
  }

  // Puts text on the clipboard. The page's own way only works in the very moment of a tap, which
  // has passed once it has asked the launcher for the text.
  @objc public func clip(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ClipArgs.self)
    DispatchQueue.main.async {
      UIPasteboard.general.string = args.text
      invoke.resolve(Opened(ok: true))
    }
  }

  // iOS's share sheet (Messages, Mail, AirDrop, Copy) for words, a link or both. `ok` says the
  // sheet came up, not that anything was sent.
  @objc public func share(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ShareArgs.self)
    DispatchQueue.main.async {
      var items: [Any] = []
      if let text = args.text, !text.isEmpty { items.append(text) }
      if let link = args.url, let url = URL(string: link) { items.append(url) }
      guard !items.isEmpty, let root = self.manager.viewController else {
        invoke.resolve(Opened(ok: false))
        return
      }
      let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
      // An iPad shows it as a bubble, which has to point somewhere: the middle of the bottom edge.
      if let bubble = sheet.popoverPresentationController {
        bubble.sourceView = root.view
        bubble.sourceRect = CGRect(x: root.view.bounds.midX, y: root.view.bounds.maxY - 60, width: 1, height: 1)
        bubble.permittedArrowDirections = []
      }
      root.present(sheet, animated: true, completion: nil)
      invoke.resolve(Opened(ok: true))
    }
  }

  // What this device is, for About and the top of a copied log. The page can't tell: its web view
  // calls an iPad a Mac and keeps the system's version to itself.
  @objc public func device(_ invoke: Invoke) throws {
    var info = utsname()
    uname(&info)
    var model = ""
    for child in Mirror(reflecting: info.machine).children {
      guard let byte = child.value as? Int8, byte != 0 else { break }
      model.append(Character(UnicodeScalar(UInt8(bitPattern: byte))))
    }
    // A simulator says which Mac chip it runs on; the model it stands in for is in its environment.
    if let sim = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { model = sim }
    DispatchQueue.main.async {
      let now = UIDevice.current
      invoke.resolve(Device(system: "\(now.systemName) \(now.systemVersion)", model: model))
    }
  }

  // How warm the device is, in Apple's four steps, whether it saves power, and how fast its screen
  // is: the record of how Big Picture keeps up carries them (ui/ios-pace.js).
  @objc public func heat(_ invoke: Invoke) throws {
    let now = ProcessInfo.processInfo
    let word: String
    switch now.thermalState {
    case .nominal: word = "normal"
    case .fair: word = "warm"
    case .serious: word = "hot"
    case .critical: word = "too hot"
    @unknown default: word = "not known"
    }
    DispatchQueue.main.async {
      let screen = self.web?.window?.screen ?? UIScreen.main
      invoke.resolve(Heat(heat: word, low: now.isLowPowerModeEnabled, screen: screen.maximumFramesPerSecond))
    }
  }
}

// Public, as in Tauri's own plugins: Xcode 27 keeps a name that isn't to the package itself, and
// the app then can't find the plugin when it's linked.
@_cdecl("init_plugin_ios_frame")
public func initPlugin() -> Plugin {
  return FramePlugin()
}
