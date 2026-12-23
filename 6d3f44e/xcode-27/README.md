# iPhone simulator tour: 6d3f44e on xcode-27

2 of 2 simulators passed. com.recomplauncher.app 0.95.0, built with Xcode 2720 (iphonesimulator27.2), for iOS 16.4 and later. 2026-12-23 07:24 UTC. [The run](https://github.com/elripalda/RecompLauncher/actions/runs/51268753970).

| Simulator | iOS | Points | Why this one | Started in | Until the page began loading | Then until its start-up screen had gone | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [iPhone Duo](#iphone-duo) | 27.2 | 393x852 | asked | 81.1 s | 45.2 s | 35.8 s | OK |
| [iPad Air 11-inch (M4)](#ipad-air-11-inch-m4) | 27.2 | 834x1210 | asked | 22.9 s | 15.3 s | 7.5 s | OK |

## iPhone Duo

<a name="iphone-duo"></a>iOS 27.2, asked. Folder: `iphone-duo/` (pictures, `facts.json`, `facts-landscape.json`, `facts-big-picture.json`, `facts-full-bp-*.json`, `motion-full-bp.json`, `page-console.txt`, `launcher-trail.txt`, `app-output.txt`, `system-log.txt`, `webkit-log.txt`).

The page: 518x754 at 3x, safe area {"bottom":34,"left":0,"right":84,"top":0}, scale 1.0000, html class `droid ios`, iOS says {"device":{"answer":{"model":"iPhone19,4","system":"iOS 27.2"}},"edges":{"answer":{"bottom":34,"left":0,"right":84,"top":0}},"room":{"answer":{"height":83,"tint":"#34f2e8"}}}, 116 games.

Note: the start-up could not be filmed (simctl recordVideo wrote nothing)

Note: no picture could be taken of settings-look

Note: no picture could be taken of settings-covers

Note: full-bp-home: iOS's safe area is bottom 34, right 84 points here, and Big Picture keeps 199px of its own pixels clear at each side for the camera

| Step | Result | File | What the page said |
| --- | --- | --- | --- |
| boot-first | OK | [01-boot-first.jpg](iphone-duo/01-boot-first.jpg) | asked for 0 ms after the app was started |
| booted | OK | [02-booted.jpg](iphone-duo/02-booted.jpg) | what shows once the start-up screen has gone, 81072 ms after the app was started (the page began loading 45190 ms after the app was started, and its start-up screen had gone 35815 ms after that) |
| setup-hello | OK | [03-setup-hello.jpg](iphone-duo/03-setup-hello.jpg) | buttons: ["Get Started"]; dot: 1 of 7; page: hello; title: Welcome to RecompLauncher |
| setup-games | OK | [04-setup-games.jpg](iphone-duo/04-setup-games.jpg) | buttons: ["Connect AltStore","Connect SideStore","Use a Certificate File","How It Works","Later"]; dot: 2 of 7; page: games; title: Let RecompLauncher Install Games |
| setup-share | OK | [05-setup-share.jpg](iphone-duo/05-setup-share.jpg) | buttons: ["Continue"]; dot: 3 of 7; page: share; title: Help improve RecompLauncher? |
| setup-account | OK | [06-setup-account.jpg](iphone-duo/06-setup-account.jpg) | buttons: ["Sign In or Create an Account","Maybe Later"]; dot: 4 of 7; page: account; title: Create an Account |
| setup-get | OK | [07-setup-get.jpg](iphone-duo/07-setup-get.jpg) | buttons: ["Next","Skip"]; dot: 5 of 7; page: get; title: Tap Get, Then Play |
| home | OK | [08-home.jpg](iphone-duo/08-home.jpg) | games: 95 |
| home-scrolled | OK | [09-home-scrolled.jpg](iphone-duo/09-home-scrolled.jpg) | scrolledTo: 679 |
| catalog | OK | [10-catalog.jpg](iphone-duo/10-catalog.jpg) | games: 60 |
| game | OK | [11-game.jpg](iphone-duo/11-game.jpg) | game: dusklight; name: Dusklight |
| get-sheet | OK | [12-get-sheet.jpg](iphone-duo/12-get-sheet.jpg) | ways: ["store:altstore","store:sidestore","pick","why"] |
| library | OK | [13-library.jpg](iphone-duo/13-library.jpg) | games: 0; 7 pictures in sight were still loading |
| achievements | OK | [14-achievements.jpg](iphone-duo/14-achievements.jpg) | 7 pictures in sight were still loading |
| settings | OK | [15-settings.jpg](iphone-duo/15-settings.jpg) | groups: ["look","covers","bp","cat","stor","ease","help","about"]; 3 pictures in sight were still loading |
| learn | OK | [16-learn.jpg](iphone-duo/16-learn.jpg) | lessons: 7; 2 pictures in sight were still loading |
| lesson | OK | [17-lesson.jpg](iphone-duo/17-lesson.jpg) | title: Your First Game; 2 pictures in sight were still loading |
| settings-look | OK |  | title: Appearance; 2 pictures in sight were still loading |
| settings-covers | OK |  | title: Covers and Names |
| settings-bp | OK | [20-settings-bp.jpg](iphone-duo/20-settings-bp.jpg) | title: Big Picture Mode |
| settings-cat | OK | [21-settings-cat.jpg](iphone-duo/21-settings-cat.jpg) | title: Catalog and Updates |
| settings-stor | OK | [22-settings-stor.jpg](iphone-duo/22-settings-stor.jpg) | title: Storage |
| settings-ease | OK | [23-settings-ease.jpg](iphone-duo/23-settings-ease.jpg) | title: Accessibility |
| settings-help | OK | [24-settings-help.jpg](iphone-duo/24-settings-help.jpg) | title: Help and Privacy |
| settings-about | OK | [25-settings-about.jpg](iphone-duo/25-settings-about.jpg) | title: About |
| search | OK | [26-search.jpg](iphone-duo/26-search.jpg) | typingIn: true |
| search-results | OK | [27-search-results.jpg](iphone-duo/27-search-results.jpg) | results: 1; word: dus |
| home-landscape | OK | [28-home-landscape.jpg](iphone-duo/28-home-landscape.jpg) | ; the simulator's picture was 2853x2007 |
| big-picture | OK | [29-big-picture.jpg](iphone-duo/29-big-picture.jpg) | wide: true; the simulator's picture was 2853x2007 |
| full-bp-home | OK | [30-full-bp-home.jpg](iphone-duo/30-full-bp-home.jpg) | games: 37; styleWas: not picked; wide: true; the simulator's picture was 2853x2007 |
| full-bp-library | OK | [31-full-bp-library.jpg](iphone-duo/31-full-bp-library.jpg) | games: 0; says: Install a recomp from the Catalog and it shows up here; the simulator's picture was 2853x2007 |
| full-bp-catalog | OK | [32-full-bp-catalog.jpg](iphone-duo/32-full-bp-catalog.jpg) | games: 25; the simulator's picture was 2853x2007 |
| full-bp-game | OK | [33-full-bp-game.jpg](iphone-duo/33-full-bp-game.jpg) | game: dusklight; name: Dusklight; the simulator's picture was 2853x2007 |
| full-bp-motion | OK | [34-full-bp-motion.jpg](iphone-duo/34-full-bp-motion.jpg) | game: dusklight; lighter: true; motion: [{"change":"open-game","frames":16,"loadingAsShown":0,"longestGap":52,"mixedFrames":4,"mixedFrom":334,"mixedLongestGap":35,"mixedMs":99,"ms":500,"perSecond":32,"syncMs":3,"timeline":[[0,1,100],[42,1,100],[67,1,100],[100,1,100],[133,2,0],[185,2,0],[215,2,0],[246,2,0],[277,2,0],[302,2,2],[334,2,18],[367,2,50],[402,2,82],[433,2,95],[467,2,100],[500,1,100]]},{"change":"back","frames":12,"loadingAsShown":0,"longestGap":153,"mixedFrames":5,"mixedFrom":388,"mixed |
| full-bp-cover-flow | SKIPPED | [35-full-bp-cover-flow.jpg](iphone-duo/35-full-bp-cover-flow.jpg) | Coming Soon has no game to save, and Cover Flow needs one in the Library |
| full-bp-settings | OK | [36-full-bp-settings.jpg](iphone-duo/36-full-bp-settings.jpg) | rows: 23; the simulator's picture was 2853x2007 |
| home-again | OK | [37-home-again.jpg](iphone-duo/37-home-again.jpg) | games: 107 |

<img src="iphone-duo/01-boot-first.jpg" width="150" title="boot-first"> <img src="iphone-duo/02-booted.jpg" width="150" title="booted"> <img src="iphone-duo/03-setup-hello.jpg" width="150" title="setup-hello"> <img src="iphone-duo/04-setup-games.jpg" width="150" title="setup-games"> <img src="iphone-duo/05-setup-share.jpg" width="150" title="setup-share"> <img src="iphone-duo/06-setup-account.jpg" width="150" title="setup-account"> <img src="iphone-duo/07-setup-get.jpg" width="150" title="setup-get"> <img src="iphone-duo/08-home.jpg" width="150" title="home"> <img src="iphone-duo/09-home-scrolled.jpg" width="150" title="home-scrolled"> <img src="iphone-duo/10-catalog.jpg" width="150" title="catalog"> <img src="iphone-duo/11-game.jpg" width="150" title="game"> <img src="iphone-duo/12-get-sheet.jpg" width="150" title="get-sheet"> <img src="iphone-duo/13-library.jpg" width="150" title="library"> <img src="iphone-duo/14-achievements.jpg" width="150" title="achievements"> <img src="iphone-duo/15-settings.jpg" width="150" title="settings"> <img src="iphone-duo/16-learn.jpg" width="150" title="learn"> <img src="iphone-duo/17-lesson.jpg" width="150" title="lesson"> <img src="iphone-duo/20-settings-bp.jpg" width="150" title="settings-bp"> <img src="iphone-duo/21-settings-cat.jpg" width="150" title="settings-cat"> <img src="iphone-duo/22-settings-stor.jpg" width="150" title="settings-stor"> <img src="iphone-duo/23-settings-ease.jpg" width="150" title="settings-ease"> <img src="iphone-duo/24-settings-help.jpg" width="150" title="settings-help"> <img src="iphone-duo/25-settings-about.jpg" width="150" title="settings-about"> <img src="iphone-duo/26-search.jpg" width="150" title="search"> <img src="iphone-duo/27-search-results.jpg" width="150" title="search-results"> <img src="iphone-duo/28-home-landscape.jpg" width="150" title="home-landscape"> <img src="iphone-duo/29-big-picture.jpg" width="150" title="big-picture"> <img src="iphone-duo/30-full-bp-home.jpg" width="150" title="full-bp-home"> <img src="iphone-duo/31-full-bp-library.jpg" width="150" title="full-bp-library"> <img src="iphone-duo/32-full-bp-catalog.jpg" width="150" title="full-bp-catalog"> <img src="iphone-duo/33-full-bp-game.jpg" width="150" title="full-bp-game"> <img src="iphone-duo/34-full-bp-motion.jpg" width="150" title="full-bp-motion"> <img src="iphone-duo/35-full-bp-cover-flow.jpg" width="150" title="full-bp-cover-flow"> <img src="iphone-duo/36-full-bp-settings.jpg" width="150" title="full-bp-settings"> <img src="iphone-duo/37-home-again.jpg" width="150" title="home-again">

## iPad Air 11-inch (M4)

<a name="ipad-air-11-inch-m4"></a>iOS 27.2, asked. Folder: `ipad-air-11-inch-m4/` (pictures, `facts.json`, `facts-landscape.json`, `facts-big-picture.json`, `facts-full-bp-*.json`, `motion-full-bp.json`, `page-console.txt`, `launcher-trail.txt`, `app-output.txt`, `system-log.txt`, `webkit-log.txt`).

The page: 729x1049 at 2x, safe area {"bottom":20,"left":0,"right":0,"top":32}, scale 1.0000, html class `droid ios`, iOS says {"device":{"answer":{"model":"iPad16,9","system":"iPadOS 27.2"}},"edges":{"answer":{"bottom":20,"left":0,"right":0,"top":32}},"room":{"answer":{"height":0,"tint":"#34f2e8"}}}, 116 games.

Note: full-bp-home: iOS's safe area is bottom 20 points here, and Big Picture keeps 0px of its own pixels clear at each side for the camera

| Step | Result | File | What the page said |
| --- | --- | --- | --- |
| boot-first | OK | [01-boot-first.jpg](ipad-air-11-inch-m4/01-boot-first.jpg) | asked for 0 ms after the app was started |
| booted | OK | [02-booted.jpg](ipad-air-11-inch-m4/02-booted.jpg) | what shows once the start-up screen has gone, 22852 ms after the app was started (the page began loading 15270 ms after the app was started, and its start-up screen had gone 7527 ms after that) |
| setup-hello | OK | [03-setup-hello.jpg](ipad-air-11-inch-m4/03-setup-hello.jpg) | buttons: ["Get Started"]; dot: 1 of 7; page: hello; title: Welcome to RecompLauncher |
| setup-games | OK | [04-setup-games.jpg](ipad-air-11-inch-m4/04-setup-games.jpg) | buttons: ["Connect AltStore","Connect SideStore","Use a Certificate File","How It Works","Later"]; dot: 2 of 7; page: games; title: Let RecompLauncher Install Games |
| setup-share | OK | [05-setup-share.jpg](ipad-air-11-inch-m4/05-setup-share.jpg) | buttons: ["Continue"]; dot: 3 of 7; page: share; title: Help improve RecompLauncher? |
| setup-account | OK | [06-setup-account.jpg](ipad-air-11-inch-m4/06-setup-account.jpg) | buttons: ["Sign In or Create an Account","Maybe Later"]; dot: 4 of 7; page: account; title: Create an Account |
| setup-get | OK | [07-setup-get.jpg](ipad-air-11-inch-m4/07-setup-get.jpg) | buttons: ["Next","Skip"]; dot: 5 of 7; page: get; title: Tap Get, Then Play |
| home | OK | [08-home.jpg](ipad-air-11-inch-m4/08-home.jpg) | games: 95 |
| home-scrolled | OK | [09-home-scrolled.jpg](ipad-air-11-inch-m4/09-home-scrolled.jpg) | scrolledTo: 944 |
| catalog | OK | [10-catalog.jpg](ipad-air-11-inch-m4/10-catalog.jpg) | games: 60 |
| game | OK | [11-game.jpg](ipad-air-11-inch-m4/11-game.jpg) | game: dusklight; name: Dusklight |
| get-sheet | OK | [12-get-sheet.jpg](ipad-air-11-inch-m4/12-get-sheet.jpg) | ways: ["store:altstore","store:sidestore","pick","why"] |
| library | OK | [13-library.jpg](ipad-air-11-inch-m4/13-library.jpg) | games: 0; 12 pictures in sight were still loading |
| achievements | OK | [14-achievements.jpg](ipad-air-11-inch-m4/14-achievements.jpg) | 8 pictures in sight were still loading |
| settings | OK | [15-settings.jpg](ipad-air-11-inch-m4/15-settings.jpg) | groups: ["look","covers","bp","cat","stor","ease","help","about"] |
| learn | OK | [16-learn.jpg](ipad-air-11-inch-m4/16-learn.jpg) | lessons: 7 |
| lesson | OK | [17-lesson.jpg](ipad-air-11-inch-m4/17-lesson.jpg) | title: Your First Game |
| settings-look | OK | [18-settings-look.jpg](ipad-air-11-inch-m4/18-settings-look.jpg) | title: Appearance |
| settings-covers | OK | [19-settings-covers.jpg](ipad-air-11-inch-m4/19-settings-covers.jpg) | title: Covers and Names |
| settings-bp | OK | [20-settings-bp.jpg](ipad-air-11-inch-m4/20-settings-bp.jpg) | title: Big Picture Mode |
| settings-cat | OK | [21-settings-cat.jpg](ipad-air-11-inch-m4/21-settings-cat.jpg) | title: Catalog and Updates |
| settings-stor | OK | [22-settings-stor.jpg](ipad-air-11-inch-m4/22-settings-stor.jpg) | title: Storage |
| settings-ease | OK | [23-settings-ease.jpg](ipad-air-11-inch-m4/23-settings-ease.jpg) | title: Accessibility |
| settings-help | OK | [24-settings-help.jpg](ipad-air-11-inch-m4/24-settings-help.jpg) | title: Help and Privacy |
| settings-about | OK | [25-settings-about.jpg](ipad-air-11-inch-m4/25-settings-about.jpg) | title: About |
| search | OK | [26-search.jpg](ipad-air-11-inch-m4/26-search.jpg) | typingIn: true |
| search-results | OK | [27-search-results.jpg](ipad-air-11-inch-m4/27-search-results.jpg) | results: 1; word: dus |
| home-landscape | SKIPPED | [28-home-landscape.jpg](ipad-air-11-inch-m4/28-home-landscape.jpg) | the page stayed upright after ios_frame orient (it answered null) |
| big-picture | OK | [29-big-picture.jpg](ipad-air-11-inch-m4/29-big-picture.jpg) | wide: false; the simulator's picture was 1640x2360 |
| full-bp-home | OK | [30-full-bp-home.jpg](ipad-air-11-inch-m4/30-full-bp-home.jpg) | games: 37; styleWas: not picked; wide: false; the simulator's picture was 1640x2360 |
| full-bp-library | OK | [31-full-bp-library.jpg](ipad-air-11-inch-m4/31-full-bp-library.jpg) | games: 0; says: Install a recomp from the Catalog and it shows up here; the simulator's picture was 1640x2360 |
| full-bp-catalog | OK | [32-full-bp-catalog.jpg](ipad-air-11-inch-m4/32-full-bp-catalog.jpg) | games: 25; the simulator's picture was 1640x2360 |
| full-bp-game | OK | [33-full-bp-game.jpg](ipad-air-11-inch-m4/33-full-bp-game.jpg) | game: dusklight; name: Dusklight; the simulator's picture was 1640x2360 |
| full-bp-motion | OK | [34-full-bp-motion.jpg](ipad-air-11-inch-m4/34-full-bp-motion.jpg) | game: dusklight; lighter: true; motion: [{"change":"open-game","frames":12,"loadingAsShown":0,"longestGap":108,"mixedFrames":3,"mixedFrom":411,"mixedLongestGap":72,"mixedMs":106,"ms":583,"perSecond":21,"syncMs":3,"timeline":[[0,1,100],[33,1,100],[70,1,100],[100,1,100],[133,2,0],[222,2,0],[330,2,0],[411,2,14],[483,2,78],[517,2,94],[550,2,100],[583,1,100]]},{"change":"back","frames":8,"loadingAsShown":0,"longestGap":251,"mixedFrames":2,"mixedFrom":521,"mixedLongestGap":94,"mixedMs":94,"ms":683,"pe |
| full-bp-cover-flow | SKIPPED | [35-full-bp-cover-flow.jpg](ipad-air-11-inch-m4/35-full-bp-cover-flow.jpg) | Coming Soon has no game to save, and Cover Flow needs one in the Library |
| full-bp-settings | OK | [36-full-bp-settings.jpg](ipad-air-11-inch-m4/36-full-bp-settings.jpg) | rows: 23; the simulator's picture was 1640x2360 |
| home-again | OK | [37-home-again.jpg](ipad-air-11-inch-m4/37-home-again.jpg) | games: 107 |

<img src="ipad-air-11-inch-m4/01-boot-first.jpg" width="150" title="boot-first"> <img src="ipad-air-11-inch-m4/02-booted.jpg" width="150" title="booted"> <img src="ipad-air-11-inch-m4/03-setup-hello.jpg" width="150" title="setup-hello"> <img src="ipad-air-11-inch-m4/04-setup-games.jpg" width="150" title="setup-games"> <img src="ipad-air-11-inch-m4/05-setup-share.jpg" width="150" title="setup-share"> <img src="ipad-air-11-inch-m4/06-setup-account.jpg" width="150" title="setup-account"> <img src="ipad-air-11-inch-m4/07-setup-get.jpg" width="150" title="setup-get"> <img src="ipad-air-11-inch-m4/08-home.jpg" width="150" title="home"> <img src="ipad-air-11-inch-m4/09-home-scrolled.jpg" width="150" title="home-scrolled"> <img src="ipad-air-11-inch-m4/10-catalog.jpg" width="150" title="catalog"> <img src="ipad-air-11-inch-m4/11-game.jpg" width="150" title="game"> <img src="ipad-air-11-inch-m4/12-get-sheet.jpg" width="150" title="get-sheet"> <img src="ipad-air-11-inch-m4/13-library.jpg" width="150" title="library"> <img src="ipad-air-11-inch-m4/14-achievements.jpg" width="150" title="achievements"> <img src="ipad-air-11-inch-m4/15-settings.jpg" width="150" title="settings"> <img src="ipad-air-11-inch-m4/16-learn.jpg" width="150" title="learn"> <img src="ipad-air-11-inch-m4/17-lesson.jpg" width="150" title="lesson"> <img src="ipad-air-11-inch-m4/18-settings-look.jpg" width="150" title="settings-look"> <img src="ipad-air-11-inch-m4/19-settings-covers.jpg" width="150" title="settings-covers"> <img src="ipad-air-11-inch-m4/20-settings-bp.jpg" width="150" title="settings-bp"> <img src="ipad-air-11-inch-m4/21-settings-cat.jpg" width="150" title="settings-cat"> <img src="ipad-air-11-inch-m4/22-settings-stor.jpg" width="150" title="settings-stor"> <img src="ipad-air-11-inch-m4/23-settings-ease.jpg" width="150" title="settings-ease"> <img src="ipad-air-11-inch-m4/24-settings-help.jpg" width="150" title="settings-help"> <img src="ipad-air-11-inch-m4/25-settings-about.jpg" width="150" title="settings-about"> <img src="ipad-air-11-inch-m4/26-search.jpg" width="150" title="search"> <img src="ipad-air-11-inch-m4/27-search-results.jpg" width="150" title="search-results"> <img src="ipad-air-11-inch-m4/28-home-landscape.jpg" width="150" title="home-landscape"> <img src="ipad-air-11-inch-m4/29-big-picture.jpg" width="150" title="big-picture"> <img src="ipad-air-11-inch-m4/30-full-bp-home.jpg" width="150" title="full-bp-home"> <img src="ipad-air-11-inch-m4/31-full-bp-library.jpg" width="150" title="full-bp-library"> <img src="ipad-air-11-inch-m4/32-full-bp-catalog.jpg" width="150" title="full-bp-catalog"> <img src="ipad-air-11-inch-m4/33-full-bp-game.jpg" width="150" title="full-bp-game"> <img src="ipad-air-11-inch-m4/34-full-bp-motion.jpg" width="150" title="full-bp-motion"> <img src="ipad-air-11-inch-m4/35-full-bp-cover-flow.jpg" width="150" title="full-bp-cover-flow"> <img src="ipad-air-11-inch-m4/36-full-bp-settings.jpg" width="150" title="full-bp-settings"> <img src="ipad-air-11-inch-m4/37-home-again.jpg" width="150" title="home-again">
