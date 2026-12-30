// How a game's log says that it isn't set up yet. The crash window offers its setup for these, and the
// issue bot (.github/scripts/triage-issues.js) keeps such a report open: the setup is the launcher's.

// A line a game carries on after ("mods: game folder not found, skipping", "cannot open
// shader_cache.bin, starting fresh") doesn't say why it stopped.
function carriesOn(line) {
  return /\b(?:skipp(?:ed|ing)|ignor(?:ed|ing)|starting fresh|carrying on|continuing)\b/i.test(line);
}
function stopLines(text) {
  return String(text || '').split('\n').filter((l) => !carriesOn(l)).join('\n');
}

// Not built yet, no built game, its files, folder or a disc not found, no ROM given. About the game
// itself, not its gamepad or a pipeline.
function notSetUpYet(text) {
  return /\bgame(?:\/\S{1,80}| code| data| files?)? (?:is not|isn't|are not|aren't) (?:set up|built) yet|no built game|(?:game files (?:were|are)|\brom) not found|game (?:folder|directory) not found|not found in the game data|\bdiscs?(?:\(s\))? \d[\d, ]{0,40} ?(?:is|are) missing|no rom (?:was )?(?:given|provided)|missing rom file/i.test(text);
}

// "Longshot isn't set up yet": the game by one of its names.
function namedNotReady(text, names) {
  const own = names.filter(Boolean).map((n) => String(n).toLowerCase());
  const notReady = [...text.matchAll(/([^\n:]{1,80}) (?:is not|isn't) (?:set up|built) yet/gi)];
  return notReady.some((m) => own.includes(m[1].trim().toLowerCase()));
}

// It asks for the copy: "Put your decrypted game dump in the games folder". Not "Put your music next
// to the ROM", a crash dump or a ROM hack. Or it says to run its setup: a setup can be for anything,
// so the line has to name the copy too.
function asksForCopy(text) {
  const ASKS_COPY = /\b(?:put|place|copy) your (?:(?!(?:next|to|in|into|crash|memory|core)\b)[\w'-]+ ){0,6}(?:dump|rom|iso|disc image|game files)\b(?! hack)/i;
  const RUN_SETUP = /\brun (?:the |its |your )?[\w-]*set-?up\b/i;
  const NAMES_COPY = /\b(?:disc|iso|rom|dump|game(?:'s)? (?:files?|data)|(?:your|pc|game) copy)\b/i;
  const SET_UP_AGAIN = /\bset the game up again\b/i;
  const NO_NEED = /(?:n't|\bnot|\bno) (?:need|have) to\b/i;
  const asksSetup = (l) => !NO_NEED.test(l) && (SET_UP_AGAIN.test(l) || (RUN_SETUP.test(l) && NAMES_COPY.test(l)));
  return text.split('\n').some((l) => ASKS_COPY.test(l) || asksSetup(l));
}

// It started without the player's game files: they aren't where it reads them.
function startedWithoutFiles(text) {
  return /entrypoint xex not found|game files (?:are )?not (?:found|installed)|game data was not found|no game in .{0,160}asking for it|no executable found \(probed|game files not found at|cannot load [^\n]{0,200}default\.xbe|the \.dat file is missing|the game is not set up yet|the game is not built yet/i.test(text);
}

// Some games print a setup status and then run for an hour: what the log says about the setup counts
// only for one that stopped early.
function stoppedEarly(secs) {
  return secs < 60;
}

// Any of these, for a report with nothing but its text to go by. `secs`: how long the game ran, when
// the report says it.
function saysNotSetUp(text, names, secs) {
  const lines = stopLines(text);
  if (startedWithoutFiles(lines)) return true;
  if (secs !== undefined && !stoppedEarly(secs)) return false;
  return notSetUpYet(lines) || namedNotReady(lines, names) || asksForCopy(lines);
}

if (typeof module !== 'undefined') module.exports = { saysNotSetUp };
