// The launcher's page in a web view of its own, set up as the launcher's is, with a stand-in for the
// core: to measure what Big Picture costs on iOS without building the whole app.
import UIKit
import WebKit

let env = ProcessInfo.processInfo.environment

class Page: UIViewController {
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
    web = WKWebView(frame: view.bounds, configuration: c)
    web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.scrollView.bounces = false
    if #available(iOS 16.4, *) { web.isInspectable = true }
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
