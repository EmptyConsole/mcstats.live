// The LuckPerms extension: players' LuckPerms groups on the dashboard.
//
// Switched on by itself the first time the server mod (2.9.0, any edition) reports players' groups, and off for good
// once an admin switches it off (src/pages/extensions.js `auto`). With it, a player's page shows their group in its colour
// under their name (when the groups aren't already the server's teams), and Admin → Teams can make the groups the
// teams, so names are coloured by group everywhere and the by-team charts and leaderboards follow them
// (src/stats/teamsync.js; their Combat scoreboard stays hidden until an admin shows it).
//
// Files here:
//   extension.js     this: registers its hooks with the dashboard (public/js/dashboard/app.js, "extensions")
//   extension.css    its styles
//   server.js    its part in the Worker: GET /api/groups
(() => {
  let el, api;
  let data = null, load = null;
  const groups = () => (load ??= api('/api/groups').then((d) => { data = d; return d; }).catch(() => { load = null; return null; }));

  // the group's chip: its colour, its name (the group's display name, else its id)
  function chip(g, id) {
    const name = g?.name || g?.prefix || id.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    return el('span', { class: 'lp-group', style: g?.color ? `--c:${g.color}` : null, title: `LuckPerms group: ${id}` }, el('i'), name);
  }

  function playerBadges(name) {
    // with the groups as the teams, the team line under the name already says it
    if (window.MCS?.team_source === 'groups') return null;
    const box = el('span', { class: 'lp-groups' });
    const fill = (d) => {
      const id = d?.players?.[name] || Object.entries(d?.players || {}).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];
      box.replaceChildren(...(id ? [chip(d.groups?.find((g) => g.id === id), id)] : []));
      box.hidden = !id;
    };
    if (data) fill(data); else { box.hidden = true; groups().then(fill); }
    return [box];
  }

  (window.MCS_EXTENSIONS ||= []).push({
    id: 'luckperms',
    setup(h) { ({ el, api } = h); },
    playerBadges,
  });
})();
