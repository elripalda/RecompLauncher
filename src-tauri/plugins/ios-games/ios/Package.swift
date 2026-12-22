// swift-tools-version:5.3

import PackageDescription

let package = Package(
  name: "tauri-plugin-ios-games",
  platforms: [
    .iOS(.v13)
  ],
  products: [
    .library(
      name: "tauri-plugin-ios-games",
      type: .static,
      targets: ["tauri-plugin-ios-games"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-ios-games",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources")
  ]
)
