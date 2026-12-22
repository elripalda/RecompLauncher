// The iPhone app's start (ios/after-init.sh puts this over Tauri's own main.mm).
//
// iOS gives an app one process, and a game played inside RecompLauncher takes it over: Play picks
// the game and opens the app again, and this start becomes the game instead of the launcher
// (src-tauri/ios/games). With no game picked, or in an app built without that part, the launcher
// starts as it always has.

#include "bindings/bindings.h"
#include <dlfcn.h>

// "No game to start", from LiveContainerMain (RL_NO_GAME in games/lc.patch).
static const int kNoGame = 77;

int main(int argc, char *argv[]) {
	void *games = dlopen("@executable_path/Frameworks/LiveContainerShared.framework/LiveContainerShared", RTLD_LAZY | RTLD_GLOBAL);
	auto play = games ? (int (*)(int, char **))dlsym(games, "LiveContainerMain") : nullptr;
	if (play) {
		int ended = play(argc, argv);
		if (ended != kNoGame) return ended;
	}
	ffi::start_app();
	return 0;
}
