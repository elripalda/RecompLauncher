#pragma once
// Stands in for the header Tauri makes, so the test app starts from the launcher's own main.mm.
namespace ffi {
extern "C" {
void start_app();
}
}
