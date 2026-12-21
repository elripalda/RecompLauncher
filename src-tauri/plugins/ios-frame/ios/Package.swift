// swift-tools-version:5.3

import PackageDescription

let package = Package(
  name: "tauri-plugin-ios-frame",
  platforms: [
    .iOS(.v13)
  ],
  products: [
    .library(
      name: "tauri-plugin-ios-frame",
      type: .static,
      targets: ["tauri-plugin-ios-frame"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-ios-frame",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources")
  ]
)
