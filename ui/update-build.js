// Play after an update. The new release's setup step runs again before the game plays (the setup
// status's `changed`), and only that step knows if there's anything to build. So Play runs it with no
// window, its button on "Starting…" (finishUpdate). Nothing to build: the game starts. A real build, or
// one that failed: this window, small, on the same setup as Easy Setup (the `setup` events in app.js),
// and the game starts when it's done.
//
// SU.upd marks Easy Setup's state as this window's. Stages: Easy Setup's own 'run', 'error' and
// 'ready'. Any other stage is about choosing a file: this window grows into Easy Setup's for it
// (updDraws).

// No window before this: most steps have said there's nothing to build by then.
const QUIET_FOR = 1000;
// A step that hasn't shown what it's doing by now gets the window anyway: a build that prints no
// progress, or a check so slow that the player should see something.
const QUIET_AT_MOST = 5000;

// The setup that's on screen, the desktop's window or Big Picture's: { id, runs }, or null.
function setupOnScreen() {
  if (inTV()) return window.tvSetupShown();
  return SU.el ? { id: SU.id, runs: SU.stage === 'run' } : null;
}

// Before an updated game starts, on the desktop and in Big Picture alike. True: it can start now.
// False: something is on screen for the player instead (a question they closed, a build, Easy Setup).
// built: its setup step ran for this press already. One that's due again after that would only run
// over and over, so the player gets the window with an error instead.
async function finishUpdate(id, built) {
  await rereadSetup(id);
  if (built && updateBuildDue(id)) return notFinished(id);
  // Its build runs already (minimized, or started another way): that one, not a second one.
  const run = setupRunOf(id);
  if ((S.setupJobs || {})[run]) {
    // The whole pack is building: its window leaves the choice of a game to the player at the end.
    if (run !== id) { setupModal(id); return false; }
    if (setupOnScreen()?.id === id) return false;
    setupOpened(id);
    updWindow(id);
    return false;
  }
  const shown = setupOnScreen();
  if (shown && shown.id === id) return false;
  if (shown && shown.runs) { toast(t('Finish the setup that\'s running first.')); return false; }
  if (updateNext(id) === 'ask') {
    const su = S.setup[id];
    const fresh = newPrepOpts(su);
    const asked = su.prepare_options.filter((o) => fresh.includes(o) || (o.required && !o.on));
    if (!(await askOpts(id, asked, true))) return false;
    if (prepBlocked(S.setup[id])) { toast(prepReq()); return false; }
  }
  const next = updateNext(id);
  if (next === 'easy') { setupModal(id); return false; }
  if (next !== 'quiet') return true;
  return (await quietBuild(id)) && (!updateBuildDue(id) || notFinished(id));
}

function notFinished(id) {
  setupOpened(id);
  updShow(id, { step: 'error', text: 'Setup didn\'t finish.' });
  return false;
}

// Its setup step, run with no window. Resolves true once it's set up, false once its window opened.
function quietBuild(id) {
  // The core counts it as Easy Setup's window from here on, as it does the window that may open.
  setupOpened(id);
  return new Promise((over) => {
    const run = { over, seen: new Set(), builds: false, waited: false };
    QUIET.set(id, run);
    run.first = setTimeout(() => { run.waited = true; if (run.builds) quietShow(id); }, QUIET_FOR);
    // Counted from when the core took it. Small ones are over by then.
    const goesOn = () => QUIET.get(id) === run;
    const started = () => {
      if (!goesOn()) return;
      if (run.asked) return quietShow(id);
      run.last = setTimeout(() => quietShow(id), QUIET_AT_MOST);
    };
    // Refused before it started (its copy is gone, the game is still open): said as any error is,
    // unless the player cancelled it meanwhile.
    const refused = (e) => { if (goesOn()) quietShow(id, { step: 'error', text: String((e && e.message) || e), bad_copy: !!(e && e.bad_copy) }); };
    setupClosing.then(() => (goesOn() ? buildAgain(id) : null)).then(started, refused);
  });
}

// A step that only checks stays on one number ("progress 0.01 Checking your disc image") until it
// says 1; one that builds, a copy read whole or a disc unpacked moves on to another. Waiting for
// another build takes as long as that one.
function quietHeard(ev) {
  const run = QUIET.get(ev.id);
  if (ev.pct > 0 && ev.pct < 1) run.seen.add(ev.pct);
  run.builds = run.builds || run.seen.size > 1 || ev.step === 'queued';
  if (run.builds && run.waited) quietShow(ev.id);
}

function quietEnd(id) {
  const run = QUIET.get(id);
  clearTimeout(run.first);
  clearTimeout(run.last);
  QUIET.delete(id);
  return run;
}

// The player opened the game's setup (Change, Setup Options) meanwhile: it's this run's own window they
// get, which starts the game at the end. Not before the core took it: it may still refuse.
function quietAsked(id) {
  const run = QUIET.get(id);
  run.asked = true;
  if (run.last) quietShow(id);
}

// Set up, and the player saw no window: the game starts once its new status is in.
function quietDone(id) {
  const run = quietEnd(id);
  setupClosed(id);
  loadSetup(id).finally(() => run.over(true));
}

// Cancelled before it had a window (from the game's page or Downloads): none opens any more, and Play
// is Play again.
function quietCancelled(id) {
  if (!QUIET.has(id)) return;
  const run = quietEnd(id);
  setupClosed(id);
  run.over(false);
}

// The quiet run gets its window, and is a running setup like any other from here on. error: how it
// ended, or the core's reason not to start it.
function quietShow(id, error) {
  const run = quietEnd(id);
  const job = (S.setupJobs || {})[id];
  if (job && !error) job.quiet = false;
  updShow(id, error);
  buildsChanged();
  run.over(false);
}

// Its window, or a message when another setup's window came up meanwhile: this one then goes on as if
// it was minimized, and its page shows that. Behind its own window the page stays as it was.
function updShow(id, error) {
  const shown = setupOnScreen();
  if (!shown || !shown.runs) return updWindow(id, error);
  const name = (byId(id) || S.library[id] || {}).name || id;
  setupClosed(id);
  toast(error ? setupFailShort(error.text || 'Setup didn\'t finish.') : tf('{name} keeps building in the background.', { name }), !!error);
  render(true);
  if (S.view === 'game') refreshGame();
}

// The run, as Easy Setup counts it (the same steps and weights), with only the steps it has. from: the
// step the window shows already, '' when it shows none. The same step again only moves its words and
// numbers and gives '': drawn whole, the ticks and the ring would start over with every line it prints.
function updRun(from) {
  const order = (SU.kept ? [] : ['read', 'verify']).concat(SU.extras ? ['extras'] : [], ['setup']);
  const st = SU.steps;
  // (the setup events' "extras" is the game's own setup step, which builds it; "setup" the launcher's
  // last few seconds after it)
  const names = { read: t('Reading your copy'), verify: t('Checking your copy'), extras: t('Building the game'), setup: t('Setting it up') };
  const sub = {
    read: st.read && st.read.text ? st.read.text : baseName(SU.path),
    verify: verifyLine(st.verify, ''),
    // The builder's own line (Compiling, 112 of 611 files changed): what it's doing right now.
    extras: (st.extras && t(st.extras.text)) || '',
    setup: (st.setup && st.setup.text) || '',
  };
  if (setupWaits(SU.id)) sub[order[0]] = t('Waiting for the build before it');
  const weight = { read: 5, verify: 40, extras: 50, setup: 5 };
  let total = 0, have = 0;
  const cur = order.indexOf(SU.step);
  for (const k of order) {
    total += weight[k];
    const s = st[k], i = order.indexOf(k);
    have += i < cur || (s && s.over) ? weight[k] : i === cur ? weight[k] * Math.min(1, (s && s.pct) || 0) : 0;
  }
  const pc = Math.round((have / total) * 100);
  const line = (k) => sub[k] || (order.indexOf(k) > Math.max(cur, 0) ? t('Next') : '');
  if (from && from === SU.step && $$('.step', SU.el).length === order.length) {
    $$('.step .k span', SU.el).forEach((el, i) => { el.textContent = line(order[i]); });
    $('.su-bar i', SU.el).style.width = pc + '%';
    $('.upd-prog span', SU.el).textContent = pc + '%';
    return '';
  }
  // Only a step that has just finished pops its tick in.
  const before = from ? order.indexOf(from) : cur;
  const rows = order.map((k, i) => {
    const done = i < cur, now = i === cur || (cur < 0 && i === 0);
    const icon = done ? `<span class="ok${i < before ? ' was' : ''}">${CHECK}</span>` : now ? '<span class="spinr"></span>' : '<span class="todo"></span>';
    return `<div class="step${!done && !now ? ' wait' : ''}">${icon}<div class="k"><b>${esc(names[k])}</b><span>${esc(line(k))}</span></div></div>`;
  }).join('');
  return `<div class="steps">${rows}</div><div class="su-bar"><i style="width:${pc}%"></i></div><div class="upd-prog"><span>${pc}%</span></div>`;
}

// Whether this window draws the stage it's on. Choosing another file (the steps, the page for a copy
// that reads as another one, the offer to make a plain copy) is on Easy Setup's own screens, as in
// Big Picture. The build after it is this window's again.
function updDraws() {
  if (SU.stage === 'error') return !/^CONVERT\|/.test(SU.err || '');
  return ['run', 'ready'].includes(SU.stage);
}

// This window's Copy and Open Full Log.
const UPD_FAIL = { p: 'su-err', row: 'su-logb', tail: 'su-tail', button: (act, label) => `<button type="button" class="btn sm" data-up="fail-${act}">${esc(label)}</button>` };

// The name of a file its setup step refused that has no row to mark (stepsMarkWrong): said over the
// reason, which often doesn't name it.
function updRefused(su) {
  const wrong = stepsWrong(SU.err);
  if (!wrong) return '';
  const row = namedInputRows(su).concat(su.inputs || []).find((r) => r.id === wrong.id);
  return row ? `<b>${esc(row.label)}</b>` : '';
}

// The failed build's button. Windows blocking its setup program fails the same every time: Close.
function updFailBtn() {
  const btn = (act, label) => `<button type="button" class="btn main big" data-up="${act}">${esc(label)}</button>`;
  if (!setupFailRetry(SU.err)) return btn('close', t('Close'));
  return btn('again', stepsWrong(SU.err) ? t('Choose Another…') : t('Try Again'));
}

function updDraw() {
  if (!SU.el || !SU.upd) return;
  const id = SU.id, box = $('.modal', SU.el);
  const from = box.classList.contains('upd') ? box.dataset.run || '' : '';
  // Small again after one of Easy Setup's screens, which then draws itself whole the next time.
  box.classList.remove('su', 'ss-modal');
  box.classList.add('upd');
  box.dataset.stage = '';
  box.dataset.run = SU.stage === 'run' ? SU.step : '';
  const a = byId(id) || { name: (S.library[id] || {}).name || id };
  const g = S.library[id] || {};
  const su = S.setup[id] || {};
  // Built: the game starts, as Play asked.
  if (SU.stage === 'ready') { closeSetup(true); return playGame(id, undefined, true); }
  const busy = SU.stage === 'run';
  const ver = busy || !g.prev_tag ? verText(g.tag) : `${verText(g.prev_tag)} → ${verText(g.tag)}`;
  // While it builds: Minimize beside the X, and the X asks to cancel.
  const xLabel = busy ? t('Cancel Setup') : t('Close');
  const min = busy ? `<button type="button" class="su-x su-min" data-up="hide" aria-label="${esc(t('Minimize'))}" title="${esc(t('Minimize'))}">${MINMARK}</button>` : '';
  const head = `${min}<button type="button" class="su-x" data-up="close" aria-label="${esc(xLabel)}" title="${esc(xLabel)}">${XMARK}</button>
    <div class="upd-head${busy ? ' has-min' : ''}"><div class="upd-art">${gameMediaHtml(a, busy ? 'is-busy' : '')}</div><div><span class="kick">${esc(t('Update'))} · ${esc(a.name)}</span>`
    + `<h2>${esc(busy ? tf('Updating {name}', { name: a.name }) : t('The Update Didn\'t Finish'))}</h2><span class="upd-ver">${esc(ver)}</span></div></div>`;
  let body = '', foot = '';
  if (busy) {
    body = updRun(from);
    if (!body) return;
    foot = `<div class="upd-foot"><span class="why">${esc(t('The game starts when it\'s done.'))}</span></div>`;
  } else {
    body = `<div class="upd-fail" role="alert">${updRefused(su)}${setupFailHtml(SU.err || 'Setup didn\'t finish.', UPD_FAIL)}</div>`;
    foot = `<div class="upd-foot"><span class="why"></span>${updFailBtn()}</div>`;
  }
  box.innerHTML = head + body + foot;
}

async function updAct(b) {
  const id = SU.id, su = S.setup[id] || {};
  switch (b.dataset.up) {
    case 'close': return closeSetup();
    case 'hide': return suBackground();
    case 'fail-copy': return setupFailAct('copy', id, SU.err);
    case 'fail-open': return setupFailAct('open', id, SU.err);
    // A refused file, or a copy picked here since: back to the steps, where the picks are. So is a
    // build from what it kept, which the player's copy can build instead. Else it builds again.
    case 'again': {
      const picks = stepsWrong(SU.err) || SU.named.copy || (su.kept && !su.copy);
      if (!picks) return suBegin(su.copy || '', true);
      SU.stage = 'steps';
      SU.err = '';
      return suDraw();
    }
  }
}

// The window for an update's build that's running, or that ended with an error: Big Picture's setup
// screen there, the small window on the desktop.
function updWindow(id, error) {
  const job = (S.setupJobs || {})[id] || {};
  const step = job.step || 'read';
  const steps = jobSteps(Object.assign({}, job, { step }));
  const run = { id, upd: true, stage: 'run', named: { at: 0 }, step, steps, ev: job, q: error ? [error] : [], at: Date.now(), path: job.copy || '', kept: stepsFromKept(id, job.copy), extras: !!job.extras, result: null, err: '', note: '' };
  if (inTV()) return window.tvUpdateRun(run);
  closeSetup(true);
  Object.assign(SU, run);
  const s = document.createElement('div');
  s.className = 'scrim';
  const name = (byId(id) || S.library[id] || {}).name || id;
  s.innerHTML = `<div class="modal upd" role="dialog" aria-modal="true" aria-label="${esc(tf('Updating {name}', { name }))}"></div>`;
  document.body.append(s);
  SU.el = s;
  s.addEventListener('click', (e) => {
    // A click beside it minimizes it while it builds (it goes on), and closes it before then.
    if (e.target === s) return suDismiss();
    const link = e.target.closest('a[data-url]');
    if (link) { e.preventDefault(); return invoke('open_url', { url: link.dataset.url }).catch(fail); }
    const b = e.target.closest('[data-up]');
    if (b) return updAct(b);
    // Easy Setup's screens, while another file is chosen.
    const su = e.target.closest('[data-su]');
    if (su) return suAct(su);
    const step = e.target.closest('[data-ss]');
    if (step) ssAct(step);
  });
  s.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); suDismiss(); }
  });
  suPump();
  const first = $('.su-x', s);
  if (first) first.focus();
}
