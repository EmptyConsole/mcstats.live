// The WysternCraft Classes extension's part in the Worker (the rest is extension.js and extension.css here). It has no
// routes and keeps nothing of its own: the class goes with the player's gear report, kept for every server by
// src/stats/gear.js (`wysternclass`), and the player page already has that report.
//
// The server mod (2.12.0, the Paper plugin with PlaceholderAPI and WysternClasses) sends `rpg.wysternclass` with each
// player's gear report: their class from %wysternclasses_class%, or "" when they have none. Even "" means the plugin
// is there, so the first upload with it switches the extension on (src/pages/extensions.js `auto`, src/stats/gear.js).
//
// Bundled into the Worker through src/pages/extensions.js, never served (public/.assetsignore).

export const wants = (report) => typeof report?.rpg?.wysternclass === 'string';
