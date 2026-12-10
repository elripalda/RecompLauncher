// Android never shows the desktop view: Big Picture mode or the phone layout covers it. The page is
// marked before anything is drawn (this runs from <head>), so the desktop view doesn't show for a
// moment at start-up either (phone.css hides it).
// The launcher says which system this is before any script here runs (page_os in lib.rs). The web
// view's own name can't be asked: on a Linux handheld (a ROG Ally, a Legion Go) WebKitGTK calls
// itself "Linux; like Android 4.4", and the desktop view was hidden there as on a phone (#708).
if (window.__RL_OS__ === 'android') document.documentElement.classList.add('droid');
