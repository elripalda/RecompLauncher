// iPhone and iPad: the covers of the big-screen Big Picture are fetched, and unpacked, a screenful or
// more before they come on the screen. They were asked for as they came into view, which a finger
// outruns: a flick down the Catalog showed a page of empty tiles that filled in a moment later. On
// every other system this file does nothing.
(() => {
  'use strict';
  if (window.__RL_OS__ !== 'ios' || typeof IntersectionObserver !== 'function') return;
  const WAITING = 'img[loading="lazy"]';
  let watching = [], timer = 0;

  // Does `act` once with everything it's given that comes within `margin` of what `list` shows.
  function near(list, margin, act) {
    const io = new IntersectionObserver((seen) => {
      for (const x of seen) {
        if (!x.isIntersecting) continue;
        io.unobserve(x.target);
        act(x.target);
      }
    }, { root: list, rootMargin: margin });
    watching.push(io);
    return io;
  }
  function fetchNow(img) {
    img.loading = 'eager';
    img.decode().catch(() => {});
  }
  // A row of games that is on the screen, or nearly: the covers past its end.
  function alongRow(row) {
    const io = near(row, '0px 100%', fetchNow);
    for (const img of row.querySelectorAll(WAITING)) io.observe(img);
  }
  function watch(page) {
    for (const io of watching) io.disconnect();
    watching = [];
    const io = near(page, '150% 0px', (el) => (el.tagName === 'IMG' ? fetchNow(el) : alongRow(el)));
    for (const row of page.querySelectorAll('.tv-rowview')) io.observe(row);
    for (const img of page.querySelectorAll(WAITING)) if (!img.closest('.tv-rowview')) io.observe(img);
  }

  // The page on the screen has new covers. After `wait` ms: a page still coming in needs its own first.
  window.iosAhead = (page, wait = 0) => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (page.isConnected) watch(page); }, wait);
  };
})();
