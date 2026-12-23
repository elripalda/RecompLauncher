// The launcher's page in a web view of its own, set up as the launcher's is, with a stand-in for the
// core: to measure what Big Picture costs on iOS without building the whole app.
import UIKit
import WebKit

let env = ProcessInfo.processInfo.environment

// What the graphics chip holds of the page: every layer with a picture of its own, its size in pixels,
// and how large it is on the screen. Pictures that weren't there the last time were painted since.
class Layers: NSObject, WKScriptMessageHandler {
  weak var web: WKWebView?
  var seen = Set<ObjectIdentifier>()
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    guard let web = web else { return }
    var moving: [String] = [], rows: [(Double, String)] = [], total = 0.0, fresh = 0.0, count = 0, now = Set<ObjectIdentifier>()
    func walk(_ l: CALayer, _ depth: Int) {
      for k in l.animationKeys() ?? [] { let a = l.animation(forKey: k); moving.append("\(type(of: a!)) \(k) \(String(format: "%.0f", (a?.duration ?? 0) * 1000)) ms on \(Int(l.bounds.width))x\(Int(l.bounds.height))") }
      if let what = l.contents {
        let s = Double(l.contentsScale), w = Double(l.bounds.width) * s, h = Double(l.bounds.height) * s, mp = w * h / 1e6
        let id = ObjectIdentifier(what as AnyObject); now.insert(id)
        total += mp; count += 1; if !seen.contains(id) { fresh += mp }
        let f = l.convert(l.bounds, to: web.layer), on = Double(f.width) * Double(web.contentScaleFactor)
        rows.append((mp, String(format: "%.0fx%.0f px (x%.2f) drawn %.2f times too large, at %.0f,%.0f %.0fx%.0f opacity %.2f d%d", w, h, s, on > 0 ? w / on : 0, f.minX, f.minY, f.width, f.height, l.opacity, depth)))
      }
      for k in l.sublayers ?? [] { walk(k, depth + 1) }
    }
    walk(web.layer, 0); seen = now
    let top = rows.sorted { $0.0 > $1.0 }.prefix(12).map { $0.1 }
    let d = try! JSONSerialization.data(withJSONObject: ["mp": total, "fresh": fresh, "layers": count, "top": top, "anims": moving, "asked": "\(m.body)"])
    web.evaluateJavaScript("window.__layers && window.__layers(\(String(data: d, encoding: .utf8)!))")
  }
}

class Page: UIViewController {
  let layers = Layers()
  var web: WKWebView!
  override var prefersStatusBarHidden: Bool { true }
  override var prefersHomeIndicatorAutoHidden: Bool { true }
  override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .landscapeRight }
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    let c = WKWebViewConfiguration()
    c.websiteDataStore = .nonPersistent()
    c.allowsInlineMediaPlayback = true
    c.mediaTypesRequiringUserActionForPlayback = []
    let boot = (try? String(contentsOfFile: env["BOOT"] ?? "", encoding: .utf8)) ?? ""
    c.userContentController.addUserScript(WKUserScript(source: boot, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    c.userContentController.add(layers, name: "layers")
    web = WKWebView(frame: view.bounds, configuration: c)
    web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.scrollView.bounces = false
    if #available(iOS 16.4, *) { web.isInspectable = true }
    layers.web = web
    view.addSubview(web)
    web.load(URLRequest(url: URL(string: env["PAGE"] ?? "http://127.0.0.1:8766/index.html")!))
  }
}

class Scene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let s = scene as? UIWindowScene else { return }
    window = UIWindow(windowScene: s)
    window?.rootViewController = Page()
    window?.makeKeyAndVisible()
  }
}

class App: UIResponder, UIApplicationDelegate {
  func application(_ a: UIApplication, configurationForConnecting s: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let c = UISceneConfiguration(name: nil, sessionRole: s.role)
    c.delegateClass = Scene.self
    return c
  }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(App.self))
