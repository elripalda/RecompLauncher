// iPhone and iPad: what the launcher teaches. Three cards at the end of first-time setup, the Learn
// page's short lessons, and a tip the first time a game's page needs one. What's said and what the
// player has already seen are here; the phone layout draws it (phone.js). On every other system this
// file does nothing.
(() => {
  'use strict';
  if (window.__RL_OS__ !== 'ios') return;
  const device = () => ({ device: window.iosDevice || 'iPhone' });
  // Kept with the settings: { seen: Learn was opened or put away, read: [lessons], tips: [shown],
  // off: tips are turned off }.
  const kept = () => ((S.settings || {}).ui || {}).ios_learn || {};
  const keep = (patch) => saveUi({ ios_learn: Object.assign({}, kept(), patch) }, true);
  const has = (list, k) => (kept()[list] || []).includes(k);
  const add = (list, k) => (has(list, k) ? Promise.resolve() : keep({ [list]: [...(kept()[list] || []), k] }));
  // A store installs the games, each an app of its own: none of this is how it works there.
  const on = () => !window.iosGames.hands();

  const LESSONS = [
    { k: 'first', icon: 'play', title: N_('Your First Game'), line: N_('Get, Play, and where it goes'), steps: () => [
      t('Open a game and tap Get. It goes inside RecompLauncher, so nothing lands on your Home Screen.'),
      t('Tap Play. You see the game\'s cover, and a moment later the game is on.'),
      tf('Every game you get is in your Library. Have as many as your {device} has room for.', device()),
    ] },
    { k: 'copy', icon: 'file', title: N_('Bring Your Own Copy'), line: N_('Which file a game wants, and how to add it'), steps: () => [
      t('Many recomps need a file from your own copy of the original game. The game\'s page says so under Your Copy.'),
      tf('Tap Add Game Files there and pick it: from this {device}, iCloud Drive or a USB drive.', device()),
      tf('Is it on your computer? Connect your {device} to it, open RecompLauncher there, and drop the file on Settings > iPhone and iPad. It goes to the right game.', device()),
    ] },
    { k: 'pad', icon: 'pad', title: N_('Play With a Controller'), line: N_('Pair one, and the menu inside a game'), steps: () => [
      t('Pair it in the Settings app, under Bluetooth. Xbox and PlayStation controllers work, and so do most others.'),
      t('In a game, hold View (Create on PlayStation) for a menu: go back to the game, take a screenshot, or quit.'),
      t('View and RB together (Create and R1) take a screenshot at once.'),
    ] },
    { k: 'back', icon: 'back', title: N_('Leave a Game'), line: N_('The way back to RecompLauncher'), steps: () => [
      t('Save in the game first, as you would on a console.'),
      t('With a controller, hold View (Create on PlayStation) and pick Quit Game.'),
      t('Without one, go to the Home Screen and open RecompLauncher again. A button at the top takes you back.'),
    ] },
    { k: 'days', icon: 'refresh', title: N_('Why 7 Days?'), line: N_('What Apple asks for, and how it renews'), steps: () => [
      t('An app signed with a free Apple ID opens for 7 days, then it has to be renewed. With a paid developer account it\'s a year.'),
      tf('RecompLauncher on your computer renews it when this {device} is connected. AltStore does it when both are on the same Wi-Fi.', device()),
      t('Your games and saves stay. RecompLauncher tells you two days before.'),
    ] },
    { k: 'saves', icon: 'saves', title: N_('Where Your Saves Are'), line: N_('They stay, even when a game goes'), steps: () => [
      tf('Each game keeps its saves in a folder of its own on this {device}.', device()),
      t('When you uninstall a game, you choose whether its saves stay. They\'re there again when you get it back.'),
      t('To copy them somewhere else, open the game\'s More Options and tap Show in Files.'),
    ] },
    { k: 'bp', icon: 'tv', title: N_('Big Picture'), line: N_('Made for a controller or a TV'), steps: () => [
      t('Big Picture fills the screen with your games and is moved around with a controller. Settings > Big Picture Mode opens it.'),
      t('It has two looks. Phone is made for a small screen. Full is the one computers have.'),
      t('Connect a controller and RecompLauncher asks whether to open it. You can change that in the same place.'),
    ] },
  ];
  const lessons = () => LESSONS.map((x) => ({ k: x.k, icon: x.icon, title: t(x.title), line: t(x.line), steps: x.steps(), read: has('read', x.k) }));

  // The cards at the end of first-time setup, by their step there. art: the picture phone.js draws.
  const CARDS = {
    get: () => ({ art: 'get', title: t('Tap Get, Then Play'), text: tf('Games open right inside RecompLauncher. You can have as many as your {device} has room for.', device()) }),
    copy: () => ({ art: 'copy', title: t('Bring Your Own Game Files'), text: t('Many recomps need a file from your own copy of the game. Its page tells you, and RecompLauncher on your computer can send it over.') }),
    back: () => ({ art: 'back', title: t('Hold View for the Way Back'), text: t('With a controller, hold View (Create on PlayStation) for screenshots and Quit Game. Without one, leave the game and open RecompLauncher again.') }),
  };

  // Tips, each shown until the player has closed it once.
  const TIPS = {
    copy: () => ({ title: t('This Game Needs Your Own Copy'), text: t('After Get, RecompLauncher asks for your game file. If it\'s on your computer, RecompLauncher there can send it over.') }),
    back: () => ({ title: t('Coming Back From a Game'), text: t('With a controller, hold View (Create on PlayStation) for a menu. Without one, leave the game and open RecompLauncher again: a button takes you back.') }),
  };
  const tip = (k) => (!on() || kept().off || has('tips', k) ? null : TIPS[k]());

  window.iosLearn = {
    on, lessons, tip,
    card: (k) => CARDS[k](),
    cards: Object.keys(CARDS),
    // Home offers Learn until it has been opened or put away.
    offer: () => on() && !kept().seen,
    seen: () => (kept().seen ? Promise.resolve() : keep({ seen: true })),
    read: (k) => add('read', k),
    got: (k) => add('tips', k),
    tipsOn: () => !kept().off,
    // Turned on again, the tips start over.
    setTips: (yes) => keep(yes ? { off: false, tips: [] } : { off: true }),
  };
})();
