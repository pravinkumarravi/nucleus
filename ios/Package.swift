// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "NucleusIOS",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "NucleusIOS", targets: ["NucleusIOS"])
    ],
    targets: [
        .target(
            name: "NucleusIOS",
            path: "Sources/NucleusIOS"
        )
    ]
)
