// A build the list doesn't name yet: the developer added one for this system, and the list still names
// the other systems only. Install goes by the release's own files then, so the window asks the core
// (build_check, the same rule) before it says there's no version for this system.
//
// Asked when a game's page opens, not for the whole list at once: that would be a request to the site
// for each of its games.

const unlistedHere = (a) => !!a.repo && !a.soon && S.os !== 'android' && !(a.systems || []).includes(S.os) && !(a.assets && a.assets[S.os]);

// The page of a game that isn't installed: its releases are read, and loadRels asks once they're in.
window.readUnlisted = (a) => { if (unlistedHere(a)) relsFor(a.repo); };

window.askUnlisted = async (repo) => {
  const ids = ((S.cat || {}).apps || []).filter((a) => a.repo === repo && unlistedHere(a)).map((a) => a.id);
  if (!ids.length) return;
  let got = {};
  try { got = await invoke('build_check', { ids }); } catch (e) { return; }
  const changed = ids.some((id) => id in got && !!got[id] !== !!S.builds[id]);
  S.builds = Object.assign({}, S.builds, got);
  if (!changed) return;
  if (S.view === 'game') refreshGame(); else render(true);
  if (window.tvRefresh) window.tvRefresh();
};
