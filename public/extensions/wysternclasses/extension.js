// The WysternCraft Classes extension: each player's WysternClasses class under their name on their page.
//
// Switched on by itself the first time the server mod (2.12.0, the Paper plugin with PlaceholderAPI) reports the
// plugin's classes, and off for good once an admin switches it off (src/pages/extensions.js `auto`). The class comes with
// the player's gear report (`gear.wysternclass`, src/stats/gear.js), so there's nothing to fetch. It's plain text, always
// in Minecraft's aqua (cyan), whatever colours the plugin gives it. A player with no class has no badge.
//
// While it's on, the MMOCore extension shows this class instead of its own (public/extensions/mmocore/extension.js):
// it leaves out its class badge under the name, and its Character card shows this class (classText, below) where
// MMOCore's would be. A server running both shows this class, not MMOCore's.
//
// Files here:
//   extension.js     this: registers its hooks with the dashboard (public/js/dashboard/app.js, "extensions")
//   extension.css    its styles
//   server.js        its part in the Worker: when it switches itself on
(() => {
  // Minecraft's aqua (§b), drawn as the site draws the game's colours (mcRuns: a text shadow on a light page)
  const CYAN = '#55ffff';
  let el, mcRuns;

  // The player's class as text in cyan, or null when they have none: for the badge here, and for the MMOCore
  // extension's Character card, which asks for it (so the colour is chosen in one place).
  const classText = (gear) => (gear?.wysternclass ? mcRuns([{ t: gear.wysternclass, c: CYAN }]) : null);

  function playerBadges(name, gear) {
    const text = classText(gear);
    return text ? [el('span', { class: 'wc-badge', title: 'Class' }, ...text)] : null;
  }

  (window.MCS_EXTENSIONS ||= []).push({
    id: 'wysternclasses',
    fromGear: true, // what it shows is read from their gear
    setup(h) { ({ el, mcRuns } = h); },
    playerBadges,
    // (not a hook: for the MMOCore extension)
    classText,
  });
})();
