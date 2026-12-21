// The launcher's native iPhone frame. The tab bar is iOS's own, so on iOS 26 it is Liquid Glass and
// on older versions it is the system's usual bar. The page under it stays the launcher's: it says
// which tabs to show (`tabs`), which one is on (`select`) and when the bar steps aside (`show`), and
// hears a tap as `window.iosFrameTab(key)`. `haptic` plays iOS's own taps for the page.

import Tauri
import UIKit
import WebKit

struct FrameTab: Decodable {
  let key: String
  let title: String
  let icon: String
  let badge: String?
}

struct TabsArgs: Decodable {
  let tabs: [FrameTab]
  let selected: String?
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

// How much of the screen's bottom the bar covers, in the page's pixels, so the page can leave room.
struct BarRoom: Encodable {
  let height: Double
}

class FramePlugin: Plugin, UITabBarDelegate {
  private var bar: UITabBar?
  private weak var web: WKWebView?
  private var keys: [String] = []

  override func load(webview: WKWebView) {
    web = webview
  }

  private func room() -> BarRoom {
    guard let bar = bar, !bar.isHidden else { return BarRoom(height: 0) }
    bar.superview?.layoutIfNeeded()
    return BarRoom(height: Double(bar.frame.height))
  }

  // The bar, made once, across the bottom of the window and under the Home indicator.
  private func made() -> UITabBar? {
    if let bar = bar { return bar }
    guard let view = manager.viewController?.view ?? web?.superview else { return nil }
    let bar = UITabBar()
    bar.delegate = self
    bar.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(bar)
    NSLayoutConstraint.activate([
      bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      bar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    self.bar = bar
    return bar
  }

  @objc public func tabs(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(TabsArgs.self)
    DispatchQueue.main.async {
      guard let bar = self.made() else {
        invoke.reject("The window isn't up yet.")
        return
      }
      let on = bar.selectedItem.map { self.keys.indices.contains($0.tag) ? self.keys[$0.tag] : "" }
      self.keys = args.tabs.map { $0.key }
      let items = args.tabs.enumerated().map { (i, t) -> UITabBarItem in
        let item = UITabBarItem(title: t.title, image: UIImage(systemName: t.icon), tag: i)
        item.badgeValue = (t.badge ?? "").isEmpty ? nil : t.badge
        return item
      }
      bar.setItems(items, animated: false)
      if let key = args.selected ?? on, let i = self.keys.firstIndex(of: key) {
        bar.selectedItem = items[i]
      }
      invoke.resolve(self.room())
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

  @objc public func show(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ShowArgs.self)
    DispatchQueue.main.async {
      guard let bar = self.bar else {
        invoke.resolve(BarRoom(height: 0))
        return
      }
      if args.visible == !bar.isHidden {
        invoke.resolve(self.room())
        return
      }
      if args.visible {
        bar.alpha = 0
        bar.isHidden = false
      }
      UIView.animate(
        withDuration: 0.22,
        animations: { bar.alpha = args.visible ? 1 : 0 },
        completion: { _ in
          if !args.visible { bar.isHidden = true }
        })
      invoke.resolve(args.visible ? self.room() : BarRoom(height: 0))
    }
  }

  @objc public func haptic(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(HapticArgs.self)
    DispatchQueue.main.async {
      switch args.kind {
      case "ok": UINotificationFeedbackGenerator().notificationOccurred(.success)
      case "err": UINotificationFeedbackGenerator().notificationOccurred(.error)
      case "pick": UISelectionFeedbackGenerator().selectionChanged()
      case "heavy": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
      default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
      }
      invoke.resolve()
    }
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard keys.indices.contains(item.tag) else { return }
    UISelectionFeedbackGenerator().selectionChanged()
    let key = keys[item.tag]
    // The key is one the page gave; written as a JSON string all the same.
    guard let data = try? JSONEncoder().encode([key]), let arr = String(data: data, encoding: .utf8) else { return }
    web?.evaluateJavaScript("window.iosFrameTab && window.iosFrameTab(\(arr)[0])", completionHandler: nil)
  }
}

@_cdecl("init_plugin_ios_frame")
func initPlugin() -> Plugin {
  return FramePlugin()
}
