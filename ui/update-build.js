// Finishing an update that needs a new build: a game set up on an older release builds again (the
// setup status's `changed`), so it's built again before it plays. Play stays
// Play: its first press opens this small window instead of Easy Setup, which is for setting a game
// up, not for updating one that's set up. It runs the same setup as Easy Setup (suBegin and the
// `setup` events in app.js) and only draws it smaller: the build, then the game starts.
//
// SU.upd marks Easy Setup's state as this window's. Stages: 'confirm' (what happens, any option the
// update added, Build Now), then Easy Setup's own 'run', 'error' and 'ready'. Any other stage of Easy
// Setup is about choosing a file: this window grows into Easy Setup's for it (updDraws).

// The words for what it's built from: what the setup step kept (prepare.keeps_copy), or the copy.
function updLead(a, su, g) {
  const ver = verText(g.tag);
  const needs = tf('{name} {version} needs a new build of the game.', { name: a.name, version: ver });
  return `${needs} ${su.kept ? t('Your copy isn\'t needed: it\'s built again from what it kept last time.') : t('It\'s built again from your copy.')}`;
}

// The options its update added (Setup Options' new ones), answered here, as their developer set them.
function updOptRows(id, su) {
  return newPrepOpts(su).map((o) => {
    const on = !!SU.updOpts[o.id];
    const link = o.license && o.license.url ? `<a href="#" data-url="${esc(o.license.url)}">${esc(o.license.name || o.license.url)}</a>` : '';
    const sub = [o.note ? esc(o.note) : '', link ? htmlFill(t('Turning it on accepts the {license}.'), { license: link }) : ''].filter(Boolean).join(' ');
    return `<div class="upd-opt"><div class="k"><b>${esc(o.label)}</b><span class="upd-new">${esc(t('New'))}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</div>`
      + `<button type="button" class="switch" role="switch" aria-checked="${on}" aria-label="${esc(o.label)}" data-up="opt" data-opt="${esc(o.id)}"></button></div>`;
  }).join('');
}

// Build Again After Updates, the same switch as the game's settings: on, the next update builds
// right after it downloads, so Play doesn't stop here again.
function updAutoRow(id, su) {
  if (!su.rebuilds) return '';
  const on = buildsAfterUpdate(id);
  const label = t('Build Again After Updates');
  return `<div class="upd-opt upd-auto"><div class="k"><b>${esc(label)}</b><span class="sub">${esc(t('Next time, it builds in the background right after the update downloads.'))}</span></div>`
    + `<button type="button" class="switch" role="switch" aria-checked="${on}" aria-label="${esc(label)}" data-up="auto"></button></div>`;
}

// The run, as Easy Setup counts it (the same steps and weights), with only the steps it has.
function updRun(a, su) {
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
  const rows = order.map((k, i) => {
    const done = i < cur, now = i === cur || (cur < 0 && i === 0);
    const icon = done ? `<span class="ok">${CHECK}</span>` : now ? '<span class="spinr"></span>' : '<span class="todo"></span>';
    return `<div class="step${!done && !now ? ' wait' : ''}">${icon}<div class="k"><b>${esc(names[k])}</b><span>${esc(sub[k] || (!done && !now ? t('Next') : ''))}</span></div></div>`;
  }).join('');
  return `<div class="steps">${rows}</div><div class="su-bar"><i style="width:${pc}%"></i></div><div class="upd-prog"><span>${pc}%</span></div>`;
}

// Whether this window draws the stage it's on. Choosing another file (the steps, the page for a copy
// that reads as another one, the offer to make a plain copy) is on Easy Setup's own screens, as in
// Big Picture. The build after it is this window's again.
function updDraws() {
  if (SU.stage === 'error') return !/^CONVERT\|/.test(SU.err || '');
  return ['confirm', 'run', 'ready'].includes(SU.stage);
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
  // Small again after one of Easy Setup's screens, which then draws itself whole the next time.
  box.classList.remove('su', 'ss-modal');
  box.classList.add('upd');
  box.dataset.stage = '';
  const a = byId(id) || { name: (S.library[id] || {}).name || id };
  const g = S.library[id] || {};
  const su = S.setup[id] || {};
  // Built: the game starts, as Play asked.
  if (SU.stage === 'ready') { closeSetup(true); return playGame(id); }
  const busy = SU.stage === 'run';
  const ver = busy || !g.prev_tag ? verText(g.tag) : `${verText(g.prev_tag)} → ${verText(g.tag)}`;
  // While it builds: Minimize beside the X, and the X asks to cancel.
  const xLabel = busy ? t('Cancel Setup') : t('Close');
  const min = busy ? `<button type="button" class="su-x su-min" data-up="hide" aria-label="${esc(t('Minimize'))}" title="${esc(t('Minimize'))}">${MINMARK}</button>` : '';
  const head = `${min}<button type="button" class="su-x" data-up="close" aria-label="${esc(xLabel)}" title="${esc(xLabel)}">${XMARK}</button>
    <div class="upd-head${busy ? ' has-min' : ''}"><div class="upd-art">${gameMediaHtml(a, busy ? 'is-busy' : '')}</div><div><span class="kick">${esc(t('Update'))} · ${esc(a.name)}</span>`
    + `<h2>${esc(busy ? tf('Updating {name}', { name: a.name }) : SU.stage === 'error' ? t('The Update Didn\'t Finish') : t('Finish the Update'))}</h2><span class="upd-ver">${esc(ver)}</span></div></div>`;
  let body = '', foot = '';
  if (SU.stage === 'confirm') {
    const opts = updOptRows(id, su);
    const blocked = prepBlocked(su);
    body = `<p>${esc(updLead(a, su, g))}${opts ? ` ${esc(t('Your other choices stay as they were.'))}` : ''}</p>`
      + (opts || `<div class="upd-note">${esc(t('Your saves and settings stay as they are.'))}</div>`)
      + updAutoRow(id, su);
    foot = `<div class="upd-foot"><span class="why">${blocked ? esc(prepReq()) : `${CHECK}${esc(t('Ready to build.'))}`}</span>`
      + `<button type="button" class="btn main big" data-up="build"${blocked ? ' disabled' : ''}>${esc(t('Build Now'))}</button></div>`;
  } else if (busy) {
    body = updRun(a, su);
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
    // A refused file, or a copy picked here since: back to the steps, where the picks are. Build Now
    // builds from the copy it was set up with.
    case 'again': {
      const picks = stepsWrong(SU.err) || SU.named.copy;
      SU.stage = picks ? 'steps' : 'confirm';
      SU.err = '';
      return suDraw();
    }
    case 'auto': await toggleRebuildAfterUpdate(parentId(id)); return updDraw();
    case 'opt': {
      const o = (su.prepare_options || []).find((x) => x.id === b.dataset.opt);
      if (!o) return;
      SU.updOpts[o.id] = !SU.updOpts[o.id];
      o.on = SU.updOpts[o.id];
      return updDraw();
    }
    case 'build': {
      if (prepBlocked(su)) return;
      // The options it added are answered now (as the switches show), so Play doesn't ask again.
      const answers = Object.fromEntries(newPrepOpts(su).map((o) => [o.id, !!SU.updOpts[o.id]]));
      if (Object.keys(answers).length) {
        SU.optsSaving = invoke('set_prepare_opts', { id, opts: answers }).catch(fail);
        for (const o of su.prepare_options || []) if (o.id in answers) { o.on = answers[o.id]; o.new = false; }
      }
      // Built from what it kept (no copy to read or check), or from the copy it was set up with.
      return suBegin(su.kept ? '' : (su.copy || ''), true);
    }
  }
}

// Play's first press after such an update: this window, on the same setup as Easy Setup.
async function updateBuildModal(id) {
  if (document.body.classList.contains('tv-on') && window.tvUpdateBuild) return window.tvUpdateBuild(id);
  // The whole pack is building: its window, which leaves the choice of a game to the player at the end.
  if (setupRunOf(id) !== id) return setupModal(id);
  if (SU.el && SU.id === id) return;
  if (SU.el && SU.stage === 'run') return toast(t('Finish the setup that\'s running first.'));
  let su = S.setup[id];
  if (su === undefined || su === 'loading') {
    await loadSetup(id);
    su = S.setup[id];
    if (SETUP_ERRORS[id]) return fail(SETUP_ERRORS[id]);
  }
  closeSetup(true);
  // The options its update added start as their developer set them (on, unless they say otherwise
  // or have a license to accept), as in Easy Setup.
  const updOpts = Object.fromEntries(newPrepOpts(su).map((o) => [o.id, !!o.on]));
  Object.assign(SU, { id, upd: true, updOpts, stage: 'confirm', named: {}, step: '', ev: {}, steps: {}, q: [], at: 0, path: '', kept: !!su.kept, extras: false, result: null, err: '', note: '' });
  // Its build still running in the background (it was hidden): that build, not a second one.
  const job = S.setupJobs && S.setupJobs[id];
  if (job) {
    const step = job.step || 'setup';
    Object.assign(SU, { stage: 'run', step, steps: jobSteps(Object.assign({}, job, { step })), ev: job, at: Date.now(), extras: !!job.extras, path: job.copy || '', kept: stepsFromKept(id, job.copy) });
  }
  const s = document.createElement('div');
  s.className = 'scrim';
  s.innerHTML = `<div class="modal upd" role="dialog" aria-modal="true" aria-label="${esc(t('Finish the Update'))}"></div>`;
  document.body.append(s);
  SU.el = s;
  setupOpened(id);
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
  updDraw();
  const first = $('[data-up="build"], .su-x', s);
  if (first) first.focus();
}
window.updateBuildModal = updateBuildModal;
