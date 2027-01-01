// Before the launcher closes while something runs, also for its own update: what runs, what closing
// does to it, and the way out the player wants. The core decides when to ask and what is under way
// (closing.rs and unfinished.rs), and closes by itself when this page doesn't say it shows the
// question.

const CLOSING_SAID = {
  setup: N_('{name} is still setting up. If you close now, it has to start again.'),
  'setup-queued': N_('{name} is waiting to be set up. If you close now, you have to start its setup again.'),
  download: N_('{name} is still downloading. If you close now, the download stops. It carries on from there when you download it again.'),
  'download-queued': N_('{name} is waiting to download. If you close now, you have to start its download again.'),
  install: N_('{name} is still installing. If you close now, it has to start again.'),
  game: N_('{name} is still running. It stays open, but its play time won\'t be counted.'),
  move: N_('{name} is being moved to another folder. If you close now, the move stops partway and leaves files in both folders.'),
  uninstall: N_('{name} is being uninstalled. If you close now, some of its files stay behind.'),
  mods: N_('A mod for {name} is being installed or removed. If you close now, you have to do it again.'),
  save: N_('A save for {name} is being put in place. If you close now, some of its files may be missing.'),
  convert: N_('{name} is being converted. If you close now, it has to start again.'),
  settings: N_('The settings you changed for {name} aren\'t saved. If you close now, the changes are lost.'),
};
// The ones that say how far they are, once that's known.
const CLOSING_SAID_PCT = {
  setup: N_('{name} is still setting up ({pct}%). If you close now, it has to start again.'),
  download: N_('{name} is still downloading ({pct}%). If you close now, the download stops. It carries on from there when you download it again.'),
};

function closingName(work) {
  const id = idOnPage(work.id);
  const plugin = S.jobs[id] && S.jobs[id].plug;
  if (plugin) return S.jobs[id].name;
  const a = byId(id);
  if (a) return recompName(a);
  return (S.library[id] && S.library[id].name) || id;
}

function closingLine(work) {
  const said = work.pct == null ? CLOSING_SAID[work.kind] : CLOSING_SAID_PCT[work.kind];
  return tf(said, { name: closingName(work), pct: work.pct });
}

// Looked for on the page, not remembered: a Big Picture sheet can go away with its page, without an
// answer, and the next X has to ask again.
const closingOpen = () => !!document.querySelector('.scrim .closing-q, .tv-sheet:not(.out) .closing-q');

// `mark`: the class that says which question it is. null: Cancel, or closed without an answer.
function askAboutWork(mark, title, work, buttons) {
  const lines = work.map(closingLine);
  const text = lines.map((l) => `<p class="${mark}">${esc(l)}</p>`).join('');
  const head = `<h3 class="${mark}">${esc(title)}</h3><div class="tv-work">${lines.map((l) => `<p class="tv-sreq-p">${esc(l)}</p>`).join('')}</div>`;
  // In Big Picture a desktop window or the setup screen can be open over the page. A sheet would be
  // under it, where nobody sees it.
  const covered = inTV() && document.querySelector('.scrim, .tv-setup:not(.out)');
  if (covered) return askDesk(title, text, buttons);
  if (inTV() && window.tvShutSheet) window.tvShutSheet();
  return ask(title, text, buttons, false, head);
}

const settingsWait = (work) => work.some((w) => w.kind === 'settings');

function askClosing({ work, tray }) {
  const save = settingsWait(work);
  const buttons = [{ label: t('Close Anyway'), icon: 'close', v: 'close', last: true }, { label: t('Cancel'), icon: 'chevL', v: null, focus: !tray && !save }];
  if (tray) buttons.unshift({ label: t('Keep Running in the Tray'), icon: 'check', v: 'tray', main: !save, focus: !save });
  if (save) buttons.unshift({ label: t('Save and Close'), icon: 'check', v: 'save', main: true, focus: true });
  return askAboutWork('closing-q', t('Close RecompLauncher?'), work, buttons);
}

// Runs an update that closes the launcher. The core answers 'asks' when that would cut something
// short; `asking` hears that the question comes up (true), and that the update goes on (false).
// Gives back the core's answer, or 'cancelled'.
async function updateAsking(cmd, asking) {
  const said = await invoke(cmd);
  if (said !== 'asks') return said;
  asking(true);
  const work = await invoke('closing_work');
  const save = settingsWait(work);
  const buttons = [{ label: t('Update Anyway'), icon: 'down', v: 'update', last: true }, { label: t('Cancel'), icon: 'chevL', v: null, focus: !save }];
  if (save) buttons.unshift({ label: t('Save and Update'), icon: 'check', v: 'save', main: true, focus: true });
  const answer = work.length ? await askAboutWork('updating-q', t('Close RecompLauncher to Update?'), work, buttons) : 'update';
  if (!answer) return 'cancelled';
  // Settings that couldn't be saved: why is on screen, and nothing closes.
  if (answer === 'save' && !(await saveAllGameSettings())) return 'cancelled';
  asking(false);
  return invoke(cmd, { anyway: true });
}

async function answerClosing(question) {
  const answer = await askClosing(question);
  if (answer === 'tray') await invoke('closing_tray');
  if (answer === 'close') await invoke('closing_close');
  if (answer === 'save' && (await saveAllGameSettings())) await invoke('closing_close');
}

T.event.listen('closing', ({ payload }) => {
  // X pressed again, or the core asking again: the question that's open stays the only one.
  if (!closingOpen()) answerClosing(payload).catch((e) => pageError('Asking before closing', e));
  if (closingOpen()) invoke('closing_shown', { n: payload.n }).catch(() => {});
});
