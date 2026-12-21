# The iPhone simulator tour

Starts the iPhone app on iOS simulators and takes a picture of every main screen, so a change can be
seen on an iPhone without having one. It runs in GitHub Actions (`.github/workflows/ios-sim.yml`) on
every push to the iPhone beta branch, and by hand from the Actions tab.

None of this ships. The app is built from the repository as it is, for the simulator instead of a
phone; nothing is added to the page for the tour. The driver talks to the launcher's own
[test control](../../docs/TEST-CONTROL.md), which is off unless the app is started with its
variable, and only this workflow starts it that way.

## What a run does

On each Mac (the one the test app is built on, and the one with the next Xcode):

1. Picks the Xcode (`xcode.cjs`): the newest finished one whose iOS simulator is on the Mac.
2. Builds the app for the simulator: `npx tauri ios build --ci --no-sign --target aarch64-sim`,
   which leaves `src-tauri/gen/apple/build/arm64-sim/RecompLauncher.app`.
3. Picks the simulators from what that Xcode offers (`devices.cjs`): the usual iPhone, the smallest,
   the largest, a foldable one where there is one, and a middle-sized iPad. No device is asked for by
   a name that might not be there. The run's `devices` box takes names instead.
4. For each simulator (`tour.cjs`): makes it, starts it, dark appearance, a 9:41 status bar, installs
   the app and starts it with test control on. It takes pictures from the first moment and asks the
   page where it has got to until the start-up screen has gone. Then it walks the screens
   (`steps.cjs`). Each step goes where a player would, through the page's own click handling, waits
   until the page says it's there and has stopped moving, and only then is the picture taken.
5. Puts the pictures and logs on the results branch (`publish.cjs`) and keeps them with the run.

The steps: the start-up (first moment, after a second, the start-up screen, Home as it first
shows), Home, Home scrolled, Catalog, the first game's page, its Get sheet, Library, Achievements,
Settings, each of Settings' pages, Search, Search with a few letters typed, Home sideways and Big
Picture mode. The Get sheet is only looked at: no store is ever pressed, so nothing is sent anywhere.
The data is real: the catalog comes from recomplauncher.com.

A simulator can't be turned or tapped from the command line. So Home sideways asks the app to turn
itself (the tab bar plugin's `orient`, which Big Picture mode uses too), and a build that can't yet
has that step marked SKIPPED, with why. And a tab is opened by the call a tap on iOS's own tab bar
makes into the page, not by a tap on the bar.

The job is red when on some simulator the app didn't get past its start-up or crashed, a step
failed, a script in the page stopped with an error, or iOS's tab bar gave the page no answer.
Everything is published either way.

## Reading the results

They're on the branch `claude/project-thread-anblte-ios-shots`, which has one commit and no
history, so fetch it fresh each time:

```
git fetch --depth 1 origin claude/project-thread-anblte-ios-shots
git checkout FETCH_HEAD -- .        # or: git worktree add ../shots FETCH_HEAD
```

`README.md` there lists what it has: the newest three commits, each with one folder per Mac. On
github.com each folder's page shows its tour, pictures and all.

```
<commit>/<Mac>/index.md              what passed, a table of every step, small pictures
<commit>/<Mac>/summary.json          the same, for a script
<commit>/<Mac>/result.txt            one line
<commit>/<Mac>/build-log.txt         the end of the build's output
<commit>/<Mac>/<simulator>/
    01-boot-first.jpg ...            the pictures, numbered in the order they were taken (600 wide)
    05-home-full.jpg                 Home at the screen's own size, to judge how sharp it's drawn
    boot-frames/000350ms.jpg ...     the start-up frame by frame (kept until one simulator's start-up
    boot.mov                         has been filmed all the way to Home), and the same as a film
    facts.json                       what the page knows: its size, scale, safe areas, classes, tab bar
    page-console.txt                 the page's errors and warnings, from its first script on
    launcher-trail.txt               the launcher's own trail
    app-output.txt                   what the app printed (a Rust panic lands here)
    system-log.txt, webkit-log.txt   what iOS logged about the app and its web engine
    crash-1.txt                      a crash report, when it crashed
    stuck.json                       what the page had on screen, when it never got past its start-up
```

A Mac whose build stopped has an `index.md` that says so, and its `build-log.txt`.

The job's log says the same in lines that are easy to search for:

```
PICKED {...}                                     the Xcode
CHOSEN <why> | <simulator> | iOS <version> | <points> | ...
STEP <simulator> | <step> | OK, FAILED or SKIPPED | <picture> | <what the page said>
FACTS <simulator> | {...}
STUCK <simulator> | {...}                        what the page had on screen when the start-up was given up on
JSERROR <simulator> | <kind> | <the error>       a script in the page stopped
JSLOG <simulator> | <kind> | <text>              an error or warning the page printed
NOTE <simulator> | <something worth knowing>
RESULT <simulator> | OK or FAILED | <why>
SUMMARY <n> of <m> simulators passed
```

## Changing it

- A new screen: add a step to `steps.cjs` (the code that runs in the page, and its place in the
  order). It should wait for what it opened and end with `done()`.
- The stand-ins in `tests/ios-sim/` let the driver run from start to end without a Mac
  (`node --test tests/ios-sim-*.test.cjs`).
