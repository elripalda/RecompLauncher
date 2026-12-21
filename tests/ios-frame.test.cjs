// The iPhone app's native side (plugins/ios-frame) and its build files can't be built or run off a
// Mac, so what has to agree between them and the rest is checked here: the commands the page calls,
// the boot colour, the link scheme and the ways the screen turns.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const swift = read('src-tauri/plugins/ios-frame/ios/Sources/FramePlugin.swift');
const phone = read('ui/phone.js');
const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
const iosConf = JSON.parse(read('src-tauri/tauri.ios.conf.json'));
const plist = read('src-tauri/Info.ios.plist');
const storyboard = read('src-tauri/ios/LaunchScreen.storyboard');

// The strings under one key of the plist that holds a list.
const plistList = (key) => {
  const at = plist.indexOf(`<key>${key}</key>`);
  assert.notEqual(at, -1, key);
  const list = plist.slice(at, plist.indexOf('</array>', at));
  return Array.from(list.matchAll(/<string>([^<]*)<\/string>/g), (m) => m[1]);
};

test('every frame command the page calls is one the Swift side has', () => {
  const has = new Set(Array.from(swift.matchAll(/@objc public func (\w+)\(_ invoke: Invoke\) throws/g), (m) => m[1]));
  const called = new Set(Array.from(phone.matchAll(/frameCall\('(\w+)'/g), (m) => m[1]));
  for (const m of phone.matchAll(/invoke\('ios_frame', \{ cmd: '(\w+)'/g)) called.add(m[1]);
  assert.ok(called.size >= 4, 'the page calls the frame');
  for (const cmd of called) assert.ok(has.has(cmd), `the Swift side has no "${cmd}"`);
  // The ones the page was written against first.
  for (const cmd of ['tabs', 'select', 'show', 'haptic']) assert.ok(has.has(cmd), cmd);
});

test('a tap on a tab reaches the page under the name the page listens on', () => {
  assert.match(swift, /window\.iosFrameTab && window\.iosFrameTab\(/);
  assert.match(phone, /window\.iosFrameTab = /);
});

test('the launch screen, the window and the frame are one boot colour', () => {
  const hex = conf.app.windows[0].backgroundColor;
  assert.match(hex, /^#[0-9a-fA-F]{6}$/);
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const c = storyboard.match(/<color key="backgroundColor" red="([\d.]+)" green="([\d.]+)" blue="([\d.]+)" alpha="1" colorSpace="custom" customColorSpace="sRGB"\/>/);
  assert.ok(c, 'the launch screen has a fixed colour, not one that follows light and dark mode');
  assert.deepEqual(c.slice(1, 4).map((v) => Math.round(Number(v) * 255)), rgb);
  const s = swift.match(/private var back = UIColor\(red: (\d+) \/ 255, green: (\d+) \/ 255, blue: (\d+) \/ 255, alpha: 1\)/);
  assert.ok(s, 'the frame starts on a fixed colour');
  assert.deepEqual(s.slice(1, 4).map(Number), rgb);
});

test('the launch screen and icon step puts the launch screen in the Xcode project', () => {
  const step = read('src-tauri/ios/after-init.sh');
  assert.match(step, /cp src-tauri\/ios\/LaunchScreen\.storyboard "\$apple\/LaunchScreen\.storyboard"/);
  assert.deepEqual(plist.match(/<key>UILaunchStoryboardName<\/key>\s*<string>([^<]*)<\/string>/)[1], 'LaunchScreen');
  const workflow = read('.github/workflows/ios.yml');
  const init = workflow.indexOf('npx tauri ios init'), after = workflow.indexOf('bash src-tauri/ios/after-init.sh'), build = workflow.indexOf('npx tauri ios build');
  assert.ok(init !== -1 && init < after && after < build, 'between making the project and building it');
});

test('the launcher\'s links open the iPhone app, and Android is left as it was', () => {
  const desktop = conf.plugins['deep-link'].desktop.schemes;
  assert.deepEqual(iosConf.plugins['deep-link'].mobile, [{ scheme: desktop }]);
  // The plist says the same as the plugin writes from that, so neither undoes the other.
  assert.deepEqual(plistList('CFBundleURLSchemes'), desktop);
  assert.match(plist, new RegExp(`<key>CFBundleURLName</key>\\s*<string>\\$\\(PRODUCT_BUNDLE_IDENTIFIER\\)\\.${desktop[0]}</string>`));
  // A `mobile` entry in the shared file would give the Android app a link filter it never had.
  assert.equal(conf.plugins['deep-link'].mobile, undefined);
});

test('the ways the frame turns an iPhone are ways its Info.plist allows', () => {
  const allowed = plistList('UISupportedInterfaceOrientations');
  assert.deepEqual(allowed, ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight']);
  // What `orient` asks of an iPhone: portrait, both landscapes, or all but upside down.
  const turn = swift.slice(swift.indexOf('private func turn('), swift.indexOf('private func colour('));
  assert.match(turn, /case "landscape": mask = \.landscape\n/);
  assert.match(turn, /case "portrait": mask = pad \? \[\.portrait, \.portraitUpsideDown\] : \.portrait\n/);
  assert.match(turn, /default: mask = pad \? \.all : \.allButUpsideDown\n/);
  assert.ok(plistList('UISupportedInterfaceOrientations~ipad').includes('UIInterfaceOrientationPortraitUpsideDown'));
});

test('no frame command waits on the main thread from the main thread', () => {
  // The Swift side answers from the main thread, so the command that reaches it never runs there.
  const lib = read('src-tauri/src/lib.rs');
  assert.match(lib, /#\[tauri::command\(async\)\]\nfn ios_frame\(/);
  // The install hands the link over from async code, which waits without a thread.
  const ios = read('src-tauri/src/ios.rs');
  assert.match(ios, /frame\(app\)\?\.run_async\("open", json!\(\{ "url": link \}\)\)\.await/);
  // Play asks for the game's app the same way.
  assert.match(ios, /frame\(app\)\?\.run_async\("launch", json!\(\{ "bundles": ids \}\)\)\.await/);
});

test('a game is only kept once the store took its link', () => {
  const ios = read('src-tauri/src/ios.rs');
  const install = ios.slice(ios.indexOf('pub async fn install('), ios.indexOf('pub fn uninstall('));
  const handed = install.indexOf('hand_over(app, &link).await'), kept = install.indexOf('l.put(id, rec)');
  assert.ok(handed !== -1 && kept !== -1 && handed < kept);
  // Refused: the message for the store that was picked, and out before anything is written.
  const refused = install.slice(handed, kept);
  assert.match(refused, /return Err\(Error::Msg\(if store == "sidestore" \{ NO_SIDESTORE \} else \{ NO_ALTSTORE \}\.into\(\)\)\);/);
});

test('the start hands over without a bare screen: launch screen, the app, then the page, one mark in one place', () => {
  // The launch screen and the app both draw the picture named LaunchMark, 112 points, in the middle.
  assert.match(storyboard, /<imageView [^>]*image="LaunchMark"/);
  assert.match(storyboard, /firstAttribute="width" constant="112"/);
  assert.match(storyboard, /firstAttribute="centerY" secondItem="5EZ-qb-Rvc" secondAttribute="centerY"/);
  assert.match(storyboard, /<image name="LaunchMark" width="112" height="112"\/>/);
  const step = read('src-tauri/ios/after-init.sh');
  assert.match(step, /cp -R src-tauri\/ios\/LaunchMark\.imageset "\$apple\/Assets\.xcassets\/LaunchMark\.imageset"/);
  const set = JSON.parse(read('src-tauri/ios/LaunchMark.imageset/Contents.json'));
  for (const image of set.images.filter((i) => i.filename)) assert.ok(fs.existsSync(path.join(__dirname, '..', 'src-tauri/ios/LaunchMark.imageset', image.filename)), image.filename);
  assert.match(swift, /UIImage\(named: "LaunchMark"\)/);
  assert.match(swift, /mark\.frame = CGRect\(x: 0, y: 0, width: 112, height: 112\)/);
  // It lifts when the page says its own is drawn, and by itself if the page never does.
  assert.match(swift, /@objc public func ready\(_ invoke: Invoke\)/);
  assert.match(swift, /asyncAfter\(deadline: \.now\(\) \+ 15\) \{ \[weak self\] in self\?\.uncover\(\) \}/);
  // The page's mark is that size in that place, and says so two frames after it's up.
  const css = read('ui/phone.css');
  assert.match(css, /html\.ios \.ph-boot \.mid svg\{position:absolute;left:50%;top:50%;width:calc\(112px\*var\(--ipt,1\)\)/);
  assert.match(phone, /requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => \{ drawn = true; t0 = performance\.now\(\); frameCall\('ready'\); \}\)\)/);
  assert.match(read('ui/tv.js'), /invoke\('ios_frame', \{ cmd: 'ready' \}\)/);
});

test('iOS itself says where the clock, camera and Home bar are, when asked and on every change', () => {
  assert.match(swift, /override func safeAreaInsetsDidChange\(\)/);
  assert.match(swift, /@objc public func edges\(_ invoke: Invoke\)/);
  assert.match(swift, /window\.iosSafe && window\.iosSafe\(\{top:/);
  assert.match(swift, /@objc public func room\(_ invoke: Invoke\)/);
  assert.match(phone, /if \(IOS\) window\.iosSafe = iosSafe;/);
  assert.match(phone, /if \(IOS\) frameCall\('edges'\)\.then\(iosSafe\);/);
});

test('an iPhone held sideways and Big Picture have no clock over them', () => {
  assert.match(swift, /let hide = immersive \|\| \(phone && size\.width > size\.height\)/);
  assert.match(swift, /flag\(root, "setPrefersStatusBarHidden:", hide\)/);
  assert.match(swift, /flag\(root, "setPrefersHomeIndicatorAutoHidden:", immersive\)/);
});

test('the accent reaches iOS as a hex colour however the styles hand it back', () => {
  const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
  const hex6 = new Function(`${phone.match(/^  const hex6 = \(v\) => \{[\s\S]*?^  \};$/m)[0]} return hex6;`)();
  // tv.css registers --acc as a colour, so the page reads it back in the rgb form.
  assert.equal(hex6('rgb(52, 242, 232)'), '#34f2e8');
  assert.equal(hex6(' #34F2E8'), '#34F2E8');
  assert.equal(hex6('#0af'), '#00aaff');
  assert.equal(hex6('rgb(8 127 140 / 1)'), '#087f8c');
  assert.equal(hex6('rgba(8, 127, 140, .5)'), undefined);
  assert.equal(hex6(''), undefined);
});
