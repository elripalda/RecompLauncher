(() => {
  window.__RL_OS__ = 'ios';
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const lib = get('rig-lib', {}), ui = get('rig-ui', {}), o = get('rig-opt', {});
  const settings = { ui, setup_done: o.setup !== true, asked_location: true, data_asked: true, share_usage: false, start_in_tv: !!o.tv };
  const heard = {};
  const emit = (n, p) => (heard[n] || []).forEach((f) => f({ payload: p }));
  window.__emit = emit;
  const games = Object.assign({ part: true, certificate: false, store: 'altstore', team: 'X' }, o.games);
  let cat = null;
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const FIRST = 'Set up games on this device first.';
  async function doInstall(id, tag) {
    const step = (phase, done, total, x) => emit('install', Object.assign({ id, phase, done: done || 0, total: total || 0 }, x));
    step('prepare'); await wait(200);
    if (!games.certificate) return step('error', 0, 0, { msg: FIRST });
    for (let i = 1; i <= 5; i++) { step('download', i * 7e6, 35e6); await wait(o.slow ? 700 : 120); }
    step('unpack'); await wait(200); step('installing', 3, 8); await wait(o.slow ? 1500 : 300);
    const a = cat.apps.find((x) => x.id === id) || { name: id };
    lib[id] = { id, name: a.name, repo: a.repo, tag: tag || a.tag, version: a.version, path: '/x', inside: !(ui.ios_get), installed_at: Date.now() / 1000, updated_at: Date.now() / 1000, played_secs: 0, last_played: 0, size: 35e6 };
    step('done', 1, 1);
  }
  const answers = {
    get_state: () => ({ os: 'ios', arch: 'aarch64', version: '0.95.0-beta.2', site: 'https://recomplauncher.com', thumbs: 'https://recompstore.com/api/thumb.php', library: lib, settings, running: [], jobs: [] }),
    get_catalog: async () => { if (!cat) cat = await (await fetch('/rig/ios-catalog.json')).json(); return { data: cat, offline: false }; },
    save_settings: (a) => { if (a && a.settings) Object.assign(settings, a.settings); localStorage.setItem('rig-ui', JSON.stringify(settings.ui)); return settings; },
    save_ui: (a) => { Object.assign(settings.ui, (a && (a.ui || a.patch)) || {}); localStorage.setItem('rig-ui', JSON.stringify(settings.ui)); return settings; },
    account_state: () => ({ signedIn: false }), ach_status: () => ({ all_off: false, games: {} }),
    migrate_scan: () => [], screenshots: () => [], adopt_scan: () => [], plugin_list: () => ({ plugins: [] }), plugin_catalog: () => ({ plugins: [] }), libraries: () => [], news: () => [], team_notes: () => [],
    recomp_games: () => ({}), rom_matches: () => ({}), game_support: () => ({}), check_updates: () => ({}), download_limits: () => ({}), net_state: () => ({ online: true }),
    install: (a) => { doInstall(a.id, a.tag); return null; },
    uninstall: async (a) => { await wait(300); delete lib[a.id]; return { left: 0 }; },
    play: async (a) => { if (o.playError) throw o.playError; return null; },
    ios_games: async ({ cmd, args }) => {
      if (cmd === 'status') return Object.assign({}, games);
      if (cmd === 'last') return o.last || null;
      if (cmd === 'ask') { if (o.noStore) return { ok: false }; if (!o.silent) setTimeout(() => { games.certificate = true; games.until = 1829000000; emit('ios-certificate', { ok: true }); }, o.askMs || 1200); return { ok: true }; }
      if (cmd === 'pick') { await wait(300); if (o.pick) return o.pick; games.certificate = true; return { ok: true }; }
      if (cmd === 'check') { await wait(700); return o.check || { ok: true }; }
      if (cmd === 'files') return { names: ['baserom.z64'], missed: 0 };
      return { ok: true };
    },
  };
  window.__rigCalls = [];
  async function invoke(cmd, args) { window.__rigCalls.push([cmd, args]); const f = answers[cmd]; return f ? f(args || {}) : null; }
  window.__TAURI__ = {
    core: { invoke, convertFileSrc: (p) => p },
    event: { listen: async (n, f) => { (heard[n] = heard[n] || []).push(f); return () => {}; }, emit: async () => {} },
    window: { getCurrentWindow: () => ({ show: async () => {}, setFocus: async () => {}, setFullscreen: async () => {}, isMaximized: async () => false, onResized: async () => () => {}, listen: async () => () => {}, label: 'main' }) },
    dialog: { open: async () => null },
  };
})();
