// Test control's first script in the launcher's window, put in before any of the page's own
// scripts and only when test control is on (mod.rs early_plugin). bridge.js comes later, once the
// page is ready, so an error while the page's scripts first run would be missed: this keeps those
// until the bridge takes them into the window's console record, then stops.
(() => {
  if (window.__rlTestEarly) return;
  const kept = [];
  const early = { kept, done: false };
  Object.defineProperty(window, '__rlTestEarly', { value: early });
  const keep = (level, text) => { if (!early.done && kept.length < 300) kept.push({ t: Date.now(), level, text: String(text == null ? '' : text).slice(0, 2000) }); };
  addEventListener('error', (e) => keep('uncaught', `${e.message} (${e.filename || ''}:${e.lineno || 0})`));
  addEventListener('unhandledrejection', (e) => keep('unhandled-rejection', e.reason && (e.reason.stack || e.reason.message) || e.reason));
})();
