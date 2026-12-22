// A tab bar made as the iPhone launcher makes it, in a few variants, to see which one keeps the
// names of the tabs that aren't on (iOS 26 leaves them out).
import UIKit

let kind = ProcessInfo.processInfo.environment["VARIANT"] ?? "a"
if let out = ProcessInfo.processInfo.environment["OUT"] { freopen(out, "w", stdout) }
let tint = UIColor(red: 0.2, green: 0.95, blue: 0.91, alpha: 1)

func image(_ name: String) -> UIImage? { UIImage(systemName: name) }

func paint(_ item: UITabBarItem) {
  if "hi".contains(kind) { return }
  guard let image = item.image else { return }
  if kind == "o" { item.setTitleTextAttributes([.foregroundColor: tint], for: .selected); return }
  item.selectedImage = image.withTintColor(tint, renderingMode: .alwaysOriginal)
  if kind == "d" { return }
  if kind == "b" { item.setTitleTextAttributes([.foregroundColor: UIColor.label], for: .normal) }
  if kind == "c" { item.setTitleTextAttributes([:], for: .normal) }
  if kind == "g" { item.setTitleTextAttributes(item.titleTextAttributes(for: .normal) ?? [:], for: .normal) }
  item.setTitleTextAttributes([.foregroundColor: tint], for: .selected)
}

class Page: UIViewController {
  let bar = UITabBar()
  let show = kind
  override func viewDidLoad() {
    super.viewDidLoad()
    overrideUserInterfaceStyle = .dark
    view.backgroundColor = UIColor(red: 0.04, green: 0.07, blue: 0.12, alpha: 1)
    let label = UILabel(frame: CGRect(x: 40, y: 200, width: 300, height: 60))
    label.text = "variant \(kind)"
    label.font = .systemFont(ofSize: 40)
    view.addSubview(label)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.make() }
  }
  func tell(_ v: UIView, _ deep: Int = 0) {
    let word = (v as? UILabel).map { " '\($0.text ?? "")' alpha \($0.alpha)" } ?? ""
    if v is UILabel || String(describing: type(of: v)).contains("Button") || deep == 0 {
      print("\(kind) \(String(repeating: " ", count: deep))\(type(of: v)) \(v.convert(v.bounds, to: bar)) hidden \(v.isHidden)\(word)")
    }
    v.subviews.forEach { tell($0, deep + 1) }
  }
  func make() {
    for t in [0.1, 3.0] { DispatchQueue.main.asyncAfter(deadline: .now() + t) { print("\(kind) at \(t)"); self.tell(self.bar); fflush(stdout) } }
    bar.tintColor = tint
    bar.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(bar)
    NSLayoutConstraint.activate([
      bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      bar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    let hide = !"ei".contains(kind)
    if hide {
      view.layoutIfNeeded()
      bar.alpha = 0
      bar.isHidden = true
    }
    let items = [("Home", "house.fill"), ("Catalog", "square.grid.2x2.fill"), ("Library", "books.vertical.fill"), ("Settings", "gearshape.fill")]
      .enumerated().map { (i, t) -> UITabBarItem in
        if kind == "p" {
          let item = UITabBarItem(title: t.0, image: image(t.1), selectedImage: image(t.1)?.withTintColor(tint, renderingMode: .alwaysOriginal))
          item.tag = i
          return item
        }
        let item = UITabBarItem(title: t.0, image: kind == "q" ? image(t.1) : nil, tag: i)
        if kind != "q" { item.image = image(t.1) }
        if kind != "f" { paint(item) }
        return item
      }
    if kind == "r" { bar.isHidden = false; bar.layoutIfNeeded() }
    bar.setItems(items, animated: false)
    if kind != "p" { bar.items?.forEach { paint($0) } }
    if kind == "m" { bar.layoutIfNeeded() }
    if kind == "r" { bar.layoutIfNeeded(); bar.isHidden = true }
    view.window?.tintColor = tint
    bar.selectedItem = items[0]
    if hide {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
        self.bar.isHidden = false
        if self.show == "j" { self.bar.setNeedsLayout(); self.bar.layoutIfNeeded() }
        if self.show == "k" { let on = self.bar.selectedItem; self.bar.setItems([], animated: false); self.bar.setItems(items, animated: false); self.bar.selectedItem = on }
        if self.show == "l" { self.bar.invalidateIntrinsicContentSize(); self.bar.subviews.forEach { $0.setNeedsLayout(); $0.layoutIfNeeded() } }
        if self.show == "n" { let on = self.bar.selectedItem; for i in items { self.bar.selectedItem = i; self.bar.layoutIfNeeded() }; self.bar.selectedItem = on }
        UIView.animate(withDuration: 0.35) { self.bar.alpha = 1 }
      }
    }
  }
}

class App: UIResponder, UIApplicationDelegate {
  func application(_ a: UIApplication, configurationForConnecting s: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let c = UISceneConfiguration(name: nil, sessionRole: s.role)
    c.delegateClass = Scene.self
    return c
  }
}
class Scene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let s = scene as? UIWindowScene else { return }
    let w = UIWindow(windowScene: s)
    w.rootViewController = Page()
    w.makeKeyAndVisible()
    window = w
  }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(App.self))
