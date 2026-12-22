// Games inside the launcher: passes the launcher's questions to the games part (`RLGames`, from
// src-tauri/ios/games), which isn't linked into the app but put in its Frameworks folder once it's
// built. That way the app builds and starts without it too, and says so ("missing").
//
// Also what a long install needs of iOS (`awake`): the screen stays on while it runs, and it gets
// iOS's few minutes of grace when the player leaves the launcher in the middle.

import Tauri
import UIKit

struct RunArgs: Decodable {
  let cmd: String
  // JSON as text: each command has its own, and RLGames reads them as they are.
  let args: String
  let step: Channel
}

struct RunAnswer: Encodable {
  var json: String?
  var error: String?
}

// `+[RLGames run:args:step:done:]`, called through its address: the class isn't known here. It keeps
// both blocks until the work is done, and Swift stops the app if that isn't said (`@escaping`).
private typealias RunGames = @convention(c) (
  AnyClass, Selector, NSString, NSDictionary,
  @escaping @convention(block) (NSDictionary) -> Void,
  @escaping @convention(block) (NSDictionary?, NSString?) -> Void
) -> Void

private func text(_ value: Any) -> String {
  guard JSONSerialization.isValidJSONObject(value), let data = try? JSONSerialization.data(withJSONObject: value) else { return "null" }
  return String(decoding: data, as: UTF8.self)
}

class GamesPlugin: Plugin {
  private static let selector = NSSelectorFromString("run:args:step:done:")
  private lazy var games: AnyClass? = {
    guard let folder = Bundle.main.privateFrameworksPath,
      let part = Bundle(path: folder + "/LiveContainerSwiftUI.framework"), part.load(),
      let found = NSClassFromString("RLGames"), class_getClassMethod(found, GamesPlugin.selector) != nil
    else { return nil }
    return found
  }()
  private var working = UIBackgroundTaskIdentifier.invalid

  @objc public func run(_ invoke: Invoke) throws {
    let ask = try invoke.parseArgs(RunArgs.self)
    let args = (try? JSONSerialization.jsonObject(with: Data(ask.args.utf8))) as? NSDictionary ?? [:]
    if ask.cmd == "awake" {
      return awake(args["on"] as? Bool ?? false, invoke)
    }
    DispatchQueue.main.async {
      guard let games = self.games, let method = class_getClassMethod(games, GamesPlugin.selector) else {
        return invoke.resolve(RunAnswer(error: "missing"))
      }
      let run = unsafeBitCast(method_getImplementation(method), to: RunGames.self)
      run(
        games, GamesPlugin.selector, ask.cmd as NSString, args,
        { step in try? ask.step.send(Step(step)) },
        { answer, why in
          if let why = why { return invoke.resolve(RunAnswer(error: why as String)) }
          invoke.resolve(RunAnswer(json: text(answer ?? [:])))
        })
    }
  }

  private func awake(_ on: Bool, _ invoke: Invoke) {
    DispatchQueue.main.async {
      UIApplication.shared.isIdleTimerDisabled = on
      if on, self.working == .invalid {
        self.working = UIApplication.shared.beginBackgroundTask(withName: "Installing a game") { self.rest() }
      } else if !on {
        self.rest()
      }
      invoke.resolve(RunAnswer(json: "{}"))
    }
  }

  private func rest() {
    guard working != .invalid else { return }
    UIApplication.shared.endBackgroundTask(working)
    working = .invalid
  }
}

// How far along RLGames is: `{phase, done, total}`.
private struct Step: Encodable {
  let phase: String
  let done: Int64
  let total: Int64

  init(_ from: NSDictionary) {
    phase = from["phase"] as? String ?? ""
    done = (from["done"] as? NSNumber)?.int64Value ?? 0
    total = (from["total"] as? NSNumber)?.int64Value ?? 0
  }
}

// Public: see FramePlugin.swift.
@_cdecl("init_plugin_ios_games")
public func initPlugin() -> Plugin {
  return GamesPlugin()
}
