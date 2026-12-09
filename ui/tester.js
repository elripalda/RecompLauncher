'use strict';
// Tester mode. An account marked Tester on the website gets Settings > Tester: a switch for Show
// Tester Games and Refresh Tester Games. The core keeps the tester list (tester.rs) and merges its
// listings into the catalog, each with `tester: {by, at}`, so they show, install and play like any
// game, with a Tester tag on their tile until they're installed. Everyone else never sees any of it.
(() => {
  const isTester = () => !!(S.account && S.account.signedIn && S.account.user && S.account.user.tester);
  window.isTester = isTester;
  // On unless the tester turned it off.
  const on = () => (S.settings.ui || {}).tester_on !== false;
  const games = () => ((S.cat && S.cat.apps) || []).filter((a) => a.tester);
  // at: when the list was last fetched, for the account `uid` (once per launch and account). next: a
  // change asked for while one was going, done right after it, so the last choice always wins.
  S.tester = { at: 0, uid: '', busy: false, why: '', next: null, was: false };

  // Asks the core for the tester list (or drops it), then the window redraws from the new catalog
  // the core announces ("catalog-fresh"). The core keeps no answer that arrives after a drop.
  async function refresh(want, quiet) {
    if (S.tester.busy) { S.tester.next = { want: !!want, quiet: !!quiet }; return; }
    S.tester.busy = true;
    const asked = uid();
    S.tester.why = '';
    if (S.view === 'settings') render(true);
    try {
      const r = await invoke('tester_refresh', { on: !!want });
      // Kept only for the account that asked: one that signed out meanwhile fetches afresh next time.
      const same = asked && asked === uid();
      S.tester.at = r && r.on && same ? Date.now() : 0;
      S.tester.uid = r && r.on && same ? asked : '';
      if (!quiet) toast(r && r.on ? t('Tester Games updated.') : t('Tester Games are hidden.'));
    } catch (e) {
      S.tester.why = t(String((e && e.message) || e || ''));
      if (!quiet) toast(S.tester.why);
    }
    S.tester.busy = false;
    const next = S.tester.next;
    S.tester.next = null;
    if (next) { refresh(next.want, next.quiet); return; }
    if (S.view === 'settings') render(true);
  }
  const uid = () => String((S.account && S.account.user && S.account.user.uid) || '');

  // After the account is read from the website: a tester with the switch on gets a fresh list once
  // per launch. The core already dropped it for anyone who isn't a tester.
  window.testerSync = () => {
    // Became a tester, or stopped being one: Settings shows or hides its Tester tab now.
    if (isTester() !== S.tester.was) { S.tester.was = isTester(); if (S.view === 'settings') render(true); }
    // Signed out, not a tester, or another account: the next tester sign-in fetches its own list.
    if (!isTester() || (S.tester.uid && S.tester.uid !== uid())) { S.tester.at = 0; S.tester.uid = ''; }
    // Switched off: make sure nothing of an earlier list is left on this PC (once per launch).
    if (isTester() && !on() && !S.tester.cleared) { S.tester.cleared = true; refresh(false, true); return; }
    if (!isTester() || S.account.offline || !on() || S.tester.at) return;
    refresh(true, true);
  };

  const when = () => {
    if (!S.tester.at) return '';
    const mins = Math.floor((Date.now() - S.tester.at) / 60000);
    return mins < 1 ? t('Updated just now') : tf('Updated {when}', { when: tn(mins, '1 min ago', '{n} min ago') });
  };

  window.testerSection = (group, row) => {
    const list = games();
    const sw = `<button type="button" class="switch" role="switch" aria-checked="${on()}" aria-label="${esc(t('Show Tester Games'))}" data-tst="switch"></button>`;
    const head = `<span class="set-gh-x muted">${esc(S.tester.busy ? t('Updating…') : when())}</span><button type="button" class="btn sm" data-tst="refresh"${on() && !S.tester.busy ? '' : ' disabled'}>${esc(t('Refresh Tester Games'))}</button>`;
    const sent = (a) => (a.tester && a.tester.by ? tf('Version {v} · Sent by {who}', { v: a.version || '?', who: a.tester.by }) : tf('Version {v}', { v: a.version || '?' }));
    const rows = list.map((a) => row(a.name || a.id, sent(a), `<span class="set-ctl2"><button type="button" class="btn sm" data-act="open" data-id="${esc(a.id)}">${esc(t('Open'))}</button></span>`)).join('');
    const empty = row(on() ? t('Nothing to Test Right Now') : t('Turned Off'), on() ? t('Games the team sends to testers show here and in your Catalog.') : t('Turn on Show Tester Games to see them.'), '');
    const note = S.tester.why ? `<p class="muted" role="status" style="margin:8px 0 0">${esc(S.tester.why)}</p>` : '';
    return group(t('Tester Mode'), row(t('Show Tester Games'), t('Games the team sends you to test show in your Catalog with a Tester tag, before anyone else can see them. Install, play and try Easy Setup like any game.'), sw))
      + group(t('Tester Games'), (rows || empty) + note, head);
  };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tst]');
    if (!b || !b.closest('.set-body')) return;
    if (b.dataset.tst === 'switch') {
      const want = !on();
      saveUi({ tester_on: want });
      refresh(want);
    } else if (b.dataset.tst === 'refresh') refresh(true);
  });
})();
