// A tab bar made as the iPhone launcher makes it, in a few variants, to see which one keeps the
// names of the tabs that aren't on (iOS 26 leaves them out).
import UIKit

let kind = ProcessInfo.processInfo.environment["VARIANT"] ?? "a"
let tint = UIColor(red: 0.2, green: 0.95, blue: 0.91, alpha: 1)

func image(_ name: String) -> UIImage? { UIImage(systemName: name) }

func paint(_ item: UITabBarItem) {
  guard let image = item.image else { return }
  item.selectedImage = image.withTintColor(tint, renderingMode: .alwaysOriginal)
  if kind == "d" { return }
  if kind == "b" { item.setTitleTextAttributes([.foregroundColor: UIColor.label], for: .normal) }
  if kind == "c" { item.setTitleTextAttributes([:], for: .normal) }
  if kind == "g" { item.setTitleTextAttributes(item.titleTextAttributes(for: .normal) ?? [:], for: .normal) }
  item.setTitleTextAttributes([.foregroundColor: tint], for: .selected)
}

class Page: UIViewController {
  let bar = UITabBar()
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
  func make() {
    bar.tintColor = tint
    bar.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(bar)
    NSLayoutConstraint.activate([
      bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      bar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    let hide = kind != "e"
    if hide {
      view.layoutIfNeeded()
      bar.alpha = 0
      bar.isHidden = true
    }
    let items = [("Home", "house.fill"), ("Catalog", "square.grid.2x2.fill"), ("Library", "books.vertical.fill"), ("Settings", "gearshape.fill")]
      .enumerated().map { (i, t) -> UITabBarItem in
        let item = UITabBarItem(title: t.0, image: nil, tag: i)
        item.image = image(t.1)
        if kind != "f" { paint(item) }
        return item
      }
    bar.setItems(items, animated: false)
    bar.items?.forEach { paint($0) }
    view.window?.tintColor = tint
    bar.selectedItem = items[0]
    if hide {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
        self.bar.isHidden = false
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
