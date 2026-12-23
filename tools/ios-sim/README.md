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
   page where it has got to until the start-up screen has gone. Then it goes through first-time
   setup, which a fresh install opens over Home, and walks the screens (`steps.cjs`). Each step goes
   where a player would, through the page's own click handling, waits until the page says it's there
   and has stopped moving, and only then is the picture taken.
5. Before the tour, plays real games in the app on one more simulator (`play.cjs`): first-time setup
   with a certificate made up for the test, Get, Play, back in the launcher, Uninstall. Its pictures
   and what worked are in `play-<image>/`, as soon as it's done.
   Then a finger flicks and taps in Big Picture through iOS itself (`fingers/`, an Xcode UI test), while
   the page writes down where its lists are in every picture (`flicks.cjs` reads that).
6. Puts the pictures and logs on the results branch (`publish.cjs`) and keeps them with the run.

The steps: the start-up (first moment, after a second, the start-up screen, what shows once it has
gone), each page of first-time setup, Home, Home scrolled, Catalog, the first game's page, its Get
sheet, Library, Achievements, Settings, Learn and one of its lessons, each of Settings' pages, Search, Search with a few letters
typed, Home sideways, Big Picture mode, and the big-screen Big Picture (below). The Get sheet is
only looked at: nothing on it is pressed. The data is real: the
catalog comes from recomplauncher.com.

The big-screen Big Picture is the one an iPad has, and an iPhone when Settings > Big Picture Style
is Full. It is started the way a player starts it: Settings > Big Picture, Full picked on the
switch where it isn't on already, then Open Big Picture Now. A start-up screen that doesn't fill the
page is a failure. Once it has gone its pages are pictured by taps on what they show: Home (`full-bp-home`), the Library, empty on a fresh
simulator (`full-bp-library`), the Catalog (`full-bp-catalog`), the first game's page
(`full-bp-game`), Cover Flow (`full-bp-cover-flow`) and Settings (`full-bp-settings`).
Between the game's page and Cover Flow its page changes are timed (`full-bp-motion`): a game opened
by a tap on its Catalog cover, Back, and taps on Home, the Library, Coming Soon and Home again, with
every frame the page draws timed until it has stopped moving. For each change it says how long
until only the new page was left, how many frames were drawn by then and the longest wait between
two, the stretch where both pages showed through each other (its frames and longest wait), and how
many pictures in sight on the new page were still loading as it began to show. Cover Flow
is a view of the Library and needs a game in it. Nothing is installed for that: a game from Coming
Soon is saved with its page's own Save button (which sends nothing while nobody is signed in),
Library View is set to Cover Flow, and the Settings step puts both back with the same button and
switch. With no game in Coming Soon the step is SKIPPED and says so. After the last page Big
Picture is left by its own "Leave Big Picture mode" row, and Big Picture Style is as it was.

A simulator's picture takes a second or so to come. The start-up's lines say when each picture was
asked for, and the start-up screen's picture is only taken while the page says that screen is up;
the page is asked again once the picture is in, and the line says so when the screen had gone
meanwhile. The `booted` line and the table in `index.md` say where a start's time went: how long
after the app was started the page began loading, and how long after that its start-up screen had
gone (both from the page's own clock, which is the Mac's).

First-time setup has a picture of each page (`setup-hello`, `setup-store` and so on, named after
the page) and is moved on with the page's last button only, which never does more than move on
(Get Started, Later, Continue) or, on the last page, close setup (Start Playing); the buttons
before it can open AltStore or the browser and are never pressed. Where setup doesn't open, one
SKIPPED line says so. A step whose screen is covered, by first-time setup or by a window of the
launcher's, is FAILED and says what covered it: its picture shows that and not the screen.

Three times the phone layout is asked what it knows about its screen, and that is checked against
what iOS says (`facts.cjs`): on Home once setup has closed, sideways, and in Big Picture mode.
Nothing is asked of iOS that changes the screen, only `ios_frame`'s `device`, `edges` (the safe
area) and `room` (the tab bar's height, 0 while it's hidden). The page has to keep clear of the safe area at
every edge, to within a pixel and a half at its scale (no room at the top is right under the
announcement bar); with nothing over the tabs iOS's tab bar has to be up, with the room the page
leaves for it; in Big Picture mode it has to be hidden. CSS's own `env()` safe area differing from
iOS's is a note, not a failure.

Each page of the big-screen Big Picture has facts of its own kind, read from the page and checked
(`facts.cjs`, `checkBigScreen`):

- The screen shows the page exactly as it's laid out: `visualViewport`'s width and height are
  within a pixel and a half of the document's. (On an iPhone the page's scale once changed in the
  moment the screen turned: the screen showed 938.5 px of a page laid out 932 wide, and Big Picture
  stopped short of the right and bottom edges.)
- Its stage, the page it draws scaled to fit, covers the screen: it starts within a pixel of the
  left and top edges and ends within a pixel and a half of the right and bottom ones.
- iOS's tab bar is hidden.
- No words run out of their box. Words count when they are wider than their own element and it
  doesn't cut them, or when they end past the right or bottom edge of the card or panel around
  them (the nearest thing with a border or background of its own). What a box cuts off or scrolls
  is left alone, and so are the long names Big Picture marks to glide (`.long`, `.glide`). Each
  one is a failure that says the words, how far they run and out of what.

The safe area there is a note: this Big Picture keeps clear of the camera by its own side margin.

A simulator can't be turned or tapped from the command line. So Home sideways asks the app to turn
itself (the tab bar plugin's `orient`, which Big Picture mode uses too), and a build that can't yet
has that step marked SKIPPED, with why. And a tab is opened by the call a tap on iOS's own tab bar
makes into the page, not by a tap on the bar.

The job is red when on some simulator the app didn't get past its start-up or crashed, a step
failed or its screen was covered, first-time setup couldn't be gone through, the page doesn't keep
clear of the safe area or disagrees with iOS about the tab bar, the big-screen Big Picture doesn't
cover the screen or has words running out of their box, a script in the page stopped with an
error, or iOS gave the page no answer. Everything is published either way.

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
    10-home-full.jpg                 Home at the screen's own size, to judge how sharp it's drawn
    boot-frames/000350ms.jpg ...     the start-up frame by frame (kept until one simulator's start-up
    boot.mov                         has been filmed all the way to Home), and the same as a film
    facts.json                       what the page knows: its size, scale, the room it keeps at each
                                     edge, classes, and what iOS says (safe area, tab bar, device)
    facts-landscape.json             the same sideways, and in Big Picture mode (when the screen
    facts-big-picture.json           got there)
    facts-full-bp-home.json ...      one for each page of the big-screen Big Picture: the page's
                                     size as laid out and as the screen shows it, where its stage
                                     lies, the words that run out of their box, and what iOS says
    motion-full-bp.json              how its page changes went, frame by frame (full-bp-motion)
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
FACTS <simulator> | <its file> | {...}
STUCK <simulator> | {...}                        what the page had on screen when the start-up was given up on
JSERROR <simulator> | <kind> | <the error>       a script in the page stopped
JSLOG <simulator> | <kind> | <text>              an error or warning the page printed
NOTE <simulator> | <something worth knowing>
RESULT <simulator> | OK or FAILED | <why>
SUMMARY <n> of <m> simulators passed
```

## Changing it

- A new screen: add a step to `steps.cjs` (the code that runs in the page, and its place in the
  order). It should wait for what it opened and end with `done()`. A step that only learns what
  it's looking at as it runs names its picture from its answer (`nameOf`), and one that leaves the
  screen another way round can have the facts read there (`facts`). A step that changes something
  to get where it goes (a setting, a saved game) answers `changed: { <what>: <how it was> }`; the
  steps after it and `UPRIGHT` are given that, put it back, and answer `changed: { <what>: null }`.
- A new page of the big-screen Big Picture: a step in `BIG_SCREEN` (steps.cjs) that goes there by
  taps (`tvSection`, `tvTap`). Its facts and checks come with it.
- A new check of what the page knows: `facts.cjs`, which answers failures and notes in plain words.
- The stand-ins in `tests/ios-sim/` let the driver run from start to end without a Mac
  (`node --test tests/ios-sim-*.test.cjs`).
