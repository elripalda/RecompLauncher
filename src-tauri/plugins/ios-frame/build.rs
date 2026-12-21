// The Swift side (ios/) is built and linked when the launcher is built for iPhone on a Mac.
const COMMANDS: &[&str] = &[];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
