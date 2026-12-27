// Liveview for visitors: eight at a time watch the real server, the rest see a copy of its world until one of them leaves
// (src/live/demoseats.js). It's on the landing page, for the server shown there (homedemo.js loads this when there's something to
// show), and on a server's own pages, in the Liveview tab of whoever isn't let into its own (public/js/dashboard/visit.js).
//
// The world is drawn by the dashboard's own Liveview (public/js/dashboard/liveview.js), given a smaller page to draw in (page()
// below) and the hooks at the bottom of it (window.MCS_LIVE_DEMO). Here is what's particular to visitors:
//   Locations     the few places there are to look at, with a barrier `radius` blocks out from each
//   the line      one WebSocket (<api>/ws) that says whether this page is live or on the copy, and takes a place
//                 when it's offered one; it's let go when nobody's looking
//   the copy      tiles of terrain (<api>/copy/…). On the real server the ground is drawn from them as well, as far as there are
//                 any, with the rest and what has changed since sent as it's seen (src/live/demokeep.js); with an older mod its own
//                 terrain takes their place
//   around it     what a demo leaves out, the four boxes (live only), who's on and what just happened
// Everything is measured from the location itself. Where that is in the server's world is never sent here, unless the server's
// admins switched coordinates on for visitors (a place's `from`; src/live/places.js).
const SENT_CHUNKS = 10; // how near what changes is sent to someone live (src/live/demokeep.js NEAR)
const VIEW_CHUNKS = 8; // how far the copy is shown, the same as the real one, so that changing over is hardly seen
const TILE = 4; // columns along a tile's side (src/live/democopy.js)
const TILES_AT_ONCE = 4;
// Live is for whoever is using it. The place is let go, and what's here goes on as it was last seen (Cached), a while after the
// view is off the screen, sooner once the page is scrolled well past it or is behind another, and when nobody has touched the page.
const AWAY_MS = 30_000, FAR_MS = 3_000, HIDDEN_MS = 5_000, STILL_MS = 3 * 60_000;
const ACTIVE_MS = 25_000; // how often at most to say someone's here
const WAIT_LIVE_MS = 1_500; // the real server's world gets this long to begin before the copy fills in
const ROWS = 4; // players listed under the view, and the height of both lists

const icon = (d) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${d}</svg>`;
const CLOSE = '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

// The page liveview.js draws in: the World part of a server's own (public/stats.html, #view-live), without what a demo hasn't got.
const page = (words) => `
<div class="ld-notes" id="ld-notes"></div>
<div${document.getElementById('view-live') ? '' : ' id="view-live"'}><div id="lv-app">
  <section class="card lv-world">
    <div class="card-head">
      <div class="card-title"><h2>World</h2><span class="card-sub" id="lv-terrain">Waiting for the game’s textures</span><span class="data-note" id="lv-throttle" hidden>Mob updates slowed down</span></div>
      <div class="range-ctl">
        <div class="live lv-status" id="lv-status-pill" role="status"><span class="dot"></span><span id="lv-status">Connecting</span></div>
        <div class="seg"><button type="button" id="lv-fullbright" aria-pressed="false" title="Light everything fully, like night vision">Fullbright</button></div>
      </div>
    </div>
    <div class="lv-stage ld-stage ld-real" id="lv-stage" data-view="map">
      <canvas id="lv-view" class="ld-view" tabindex="0" aria-label="3D view of the server’s world"></canvas>
      <div class="lv-hud" id="lv-hud"><b id="lv-hud-pos"></b><span id="lv-hud-more"></span></div>
      <div class="lv-cross"></div>
      <div class="lv-help">Click the view to fly, or drag to look around.</div>
      <div class="ld-nudge" id="ld-nudge" role="status" hidden>
        <svg class="ld-nudge-mouse" width="14" height="20" viewBox="0 0 7 10" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M1 0h5v1H1zM0 1h1v8H0zM6 1h1v8H6zM1 9h5v1H1zM1 4h5v1H1zM3 1h1v3H3z"/><path class="ld-nudge-btn" d="M1 1h2v3H1z"/></svg>
        <span id="ld-nudge-text">Click inside the world to look around and fly</span>
      </div>
      <div class="lv-banner" id="lv-banner" hidden></div>
      <div class="lv-banner" id="lv-notice" hidden></div>
      <div class="lv-follow" id="lv-follow-bar" hidden>
        <span>Following <strong id="lv-follow-name"></strong></span>
        <div class="seg" role="group" aria-label="View">
          <button type="button" data-follow="first" title="What they see">First person</button>
          <button type="button" data-follow="back" title="Behind them">Behind</button>
          <button type="button" data-follow="front" title="In front, facing them">In front</button>
        </div>
        <button type="button" class="btn" id="lv-follow-stop" title="Stop following (Esc)">Stop</button>
      </div>
      <div class="lv-tools">
        <button type="button" id="lv-menu-btn" title="Locations to look at (M)">${icon('<path d="M8 14.2S3.4 9.9 3.4 6.4a4.6 4.6 0 0 1 9.2 0C12.6 9.9 8 14.2 8 14.2z"/><circle cx="8" cy="6.4" r="1.5"/>')}<span>Locations</span></button>
        <button type="button" id="lv-chat-btn" title="Chat (T or Enter)">${icon('<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>')}<span>Chat</span></button>
        <button type="button" id="lv-keys-btn" title="What the keys and mouse do" aria-expanded="false" aria-controls="lv-keys">${icon('<rect x="1.5" y="4" width="13" height="8"/><path d="M4 6.5h1M7.5 6.5h1M11 6.5h1M4.5 9.5h7"/>')}<span>Keys</span></button>
        <button type="button" id="lv-settings-btn" title="Fly speed, mouse, field of view, sky and weather" aria-expanded="false" aria-controls="lv-settings">${icon('<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><path d="M5.5 3v3M10.5 6.5v3M7 10v3"/>')}<span>Settings</span></button>
        <button type="button" id="lv-full-btn" title="Fullscreen (F)">${icon('<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>')}<span>Fullscreen</span></button>
      </div>
      <form class="lv-pop lv-settings" id="lv-settings" hidden autocomplete="off">
        <div class="lv-pop-head"><h3>Settings</h3><button type="button" class="btn btn-quiet" id="lv-settings-reset">Reset</button></div>
        <label class="lv-range"><span>Fly speed</span><output id="lv-set-speed-out"></output><input type="range" id="lv-set-speed" min="0" max="100" step="1" aria-label="Fly speed"></label>
        <label class="lv-range"><span>Ctrl speeds up by</span><output id="lv-set-sprint-out"></output><input type="range" id="lv-set-sprint" min="1" max="10" step="0.5" aria-label="How much faster Ctrl flies"></label>
        <label class="lv-range"><span>Mouse sensitivity</span><output id="lv-set-sens-out"></output><input type="range" id="lv-set-sens" min="10" max="300" step="5" aria-label="Mouse sensitivity"></label>
        <label class="lv-range"><span>Field of view</span><output id="lv-set-fov-out"></output><input type="range" id="lv-set-fov" min="30" max="110" step="1" aria-label="Field of view"></label>
        <label class="adm-check"><input type="checkbox" id="lv-set-invert"> Invert mouse up and down</label>
        <label class="adm-check"><input type="checkbox" id="lv-set-sky"> Sun, moon and stars</label>
        <label class="adm-check"><input type="checkbox" id="lv-set-clouds"> Clouds</label>
        <label class="adm-check"><input type="checkbox" id="lv-set-weather"> Rain, thunder and lightning</label>
      </form>
      <div class="lv-pop lv-keys" id="lv-keys" hidden>
        <div class="lv-pop-head"><h3>Keys and mouse</h3><button type="button" class="icon-btn" id="lv-keys-close" aria-label="Close" title="Close (Esc)">${CLOSE}</button></div>
        <h4>Moving around</h4>
        <dl>
          <dt><kbd>Click</kbd></dt><dd>Fly: the mouse looks around. <kbd>Esc</kbd> lets go.</dd>
          <dt><kbd>Drag</kbd></dt><dd>Look around without flying.</dd>
          <dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dt><dd>Move.</dd>
          <dt><kbd>Space</kbd><kbd>Shift</kbd></dt><dd>Up and down.</dd>
          <dt><kbd>Ctrl</kbd></dt><dd>Faster. Scroll while flying to set the speed.</dd>
          <dt><kbd>M</kbd></dt><dd>Locations.</dd>
        </dl>
        <h4>Players and blocks</h4>
        <dl>
          <dt><kbd>Click</kbd> a player</dt><dd>See what they carry, or follow them.</dd>
          <dt><kbd>E</kbd></dt><dd>Inventory of the player you follow, or the nearest one.</dd>
          <dt><kbd>Right-click</kbd> a block</dt><dd>Look in anything that holds items: chests, barrels, furnaces, hoppers and more.</dd>
          <dt><kbd>V</kbd></dt><dd>Switch the view while following. <kbd>Esc</kbd> stops.</dd>
        </dl>
        <h4>Chat and the page</h4>
        <dl>
          <dt><kbd>T</kbd><kbd>Enter</kbd></dt><dd>Chat.</dd>
          <dt><kbd>F</kbd></dt><dd>Fullscreen.</dd>
        </dl>
      </div>
      <div class="lv-chat" id="lv-chat-lines" aria-live="polite"></div>
      <form class="lv-chat-input" id="lv-chat-form" hidden><input id="lv-chat-input" autocomplete="off" spellcheck="false" maxlength="256" aria-label="Chat message"></form>
      <aside class="lv-pop ld-places" id="lv-side" hidden>
        <div class="lv-pop-head"><h3>Locations</h3><button type="button" class="icon-btn" id="lv-side-close" aria-label="Close" title="Close (Esc)">${CLOSE}</button></div>
        <div id="lv-side-list"></div>
      </aside>
      <div class="lv-screen-wrap" id="lv-screen-wrap" hidden><div id="lv-screen-host"></div></div>
    </div>
  </section>
  <div class="toast lv-toast" id="lv-toast" role="status" hidden></div>
</div></div>
<div class="tiles" id="ld-tiles" hidden>
  <div class="tile"><div class="tile-label">${words.online}</div><div class="tile-value" id="ld-s-online">–</div><div class="tile-sub">${words.onlineSub}</div></div>
  <div class="tile"><div class="tile-label">${words.tick}</div><div class="tile-value" id="ld-s-mspt">–</div><div class="tile-sub">${words.tickSub}</div></div>
  <div class="tile"><div class="tile-label">${words.mobs}</div><div class="tile-value" id="ld-s-mobs">–</div><div class="tile-sub">${words.mobsSub}</div></div>
  <div class="tile"><div class="tile-label">${words.watching}</div><div class="tile-value" id="ld-s-viewers">–</div><div class="tile-sub">${words.watchingSub}</div></div>
</div>
<div class="grid2 ld-lists">
  <section class="card"><div class="card-head"><div class="card-title"><h2>${words.players}</h2><span class="card-sub" id="ld-online-sub"></span></div></div><div id="ld-players"></div></section>
  <section class="card"><div class="card-head"><div class="card-title"><h2>${words.activity}</h2></div></div><div class="ld-feed" id="ld-feed"></div></section>
</div>`;

const $ = (id) => document.getElementById(`ld-${id}`);
const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

// home: what home.js shares, or visit.js its like; state: the answer of GET <api>. home.api: where that is; home.backend: which of
// a network's worlds.
export async function mountDemo(home, state) {
  const API = home.api ?? '/api/site/demo';
  const from = (path, query = {}) => { const q = new URLSearchParams({ ...query, ...(home.backend && { backend: home.backend }) }).toString(); return `${API}${path}${q ? `?${q}` : ''}`; };
  const { L, Ln } = home;
  const may = (what) => state.may?.[what] !== false; // what the server's admins let visitors do (src/live/democonfig.js MAY)
  const server = home.data.name;
  const body = document.getElementById('lv-demo');
  body.innerHTML = page({
    online: L('Online now'), onlineSub: L('players on the server'), tick: L('Tick time'), tickSub: L('ms per tick, 50 is the limit'),
    mobs: L('Mobs nearby'), mobsSub: L('around your camera'), watching: L('Watching'), watchingSub: L('visitors on the real server'),
    players: L('Players online'), activity: L('Recent activity'),
  });
  body.classList.add('ld-demo');

  /* ---------------- which location, and which world is shown ---------------- */
  let place = state.places.find((p) => p.copy) && !state.live ? state.places.find((p) => p.copy) : state.places[0];
  let middle = null; // { x, y, z, radius } of the location, from the server or the copy
  let seat = null; // { live, why } as the line last said, null until it has
  let used = 0;
  let showing = 'none'; // 'copy', or 'live' once the real server's world is on its way in
  let placed = false; // the camera has been put at this location
  let accept = false; // terrain on the socket is this location's
  let kept = false; // live, with the ground from the copy's tiles
  let feeding = false; // what's being read is the copy's
  let looking = false; // the view is on screen, in a tab someone's looking at
  const stale = new Set(); // sections drawn from the other world, until this one's are there instead
  let lv = null; // liveview.js's parts

  /* ---------------- the barrier ---------------- */
  // As the game's world border: a wall that shows as you come near, and that nobody gets past.
  let barrier = null;
  let toldAt = 0;
  function buildBarrier() {
    const { THREE } = lv;
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.BackSide,
      uniforms: { eye: { value: new THREE.Vector3() }, slide: { value: 0 } },
      vertexShader: 'varying vec3 p; void main() { vec4 w = modelMatrix * vec4(position, 1.0); p = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `precision highp float; varying vec3 p; uniform vec3 eye; uniform float slide;
void main() {
  float near = 1.0 - smoothstep(12.0, 44.0, distance(p, eye));
  vec3 q = floor(p * 4.0) / 4.0;
  float band = mod(floor((q.x + q.y + q.z + slide) * 2.0), 8.0);
  float a = near * (band < 2.0 ? 0.62 : 0.2);
  if (a < 0.01) discard;
  gl_FragColor = vec4(0.13, 0.63, 1.0, a);
}`,
    });
    barrier = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    barrier.renderOrder = 5;
    barrier.frustumCulled = false;
    barrier.visible = false;
    lv.scene.add(barrier);
  }
  // Stops the camera at the barrier. Called for every frame, whatever moved it. (The server holds it there too.)
  function keepInside(at, velocity) {
    if (!middle) return;
    let hit = false;
    for (const axis of ['x', 'y', 'z']) {
      const to = Math.max(middle[axis] - middle.radius + 0.3, Math.min(middle[axis] + middle.radius - 0.3, at[axis]));
      if (to === at[axis]) continue;
      at[axis] = to;
      velocity[axis] = 0;
      hit = true;
    }
    if (hit && performance.now() - toldAt > 8000) {
      toldAt = performance.now();
      lv.toast(`That’s as far as this demo goes from ${place.name}. Press M for another location.`);
    }
  }
  function onFrame(dt) {
    if (!barrier) return;
    const at = lv.camera.position;
    barrier.visible = !!middle && ['x', 'y', 'z'].some((axis) => middle.radius - Math.abs(at[axis] - middle[axis]) < 44);
    if (!barrier.visible) return;
    barrier.position.set(middle.x, middle.y, middle.z);
    barrier.scale.setScalar(middle.radius * 2);
    barrier.material.uniforms.eye.value.copy(at);
    barrier.material.uniforms.slide.value = (barrier.material.uniforms.slide.value + dt * 0.8) % 1000;
  }

  // Puts the camera at the location, once for each visit to it: changing between the copy and the real server leaves it be.
  function settleAt(where) {
    middle = where;
    if (placed) return;
    placed = true;
    lv.camera.position.set(where.x, where.y + 1.6, where.z);
    lv.look(Math.PI - (place.yaw ?? 180) * Math.PI / 180, -(place.pitch ?? 5) * Math.PI / 180);
  }

  /* ---------------- the copy ---------------- */
  // The copy the ground is drawn from: { v, atlas, radius, edits }. Live, it's what the relay said ('tiles'), which may be one that's only
  // begun; without a place on the real server it's the one offered to everyone (place.copy), else that same one still, if there was any.
  let land = null;
  const ground = () => (kept || !place.copy || land?.v === place.copy.v ? land : place.copy);
  const tiles = new Map(); // "tx.tz" -> { here, n, old, y } of it as it's shown now: whether it has come, its number (edits), whether there's a newer
  // one, and at what height the camera was when it last got a number without being asked for again (see onEdits)
  const changed = new Map(); // section -> its frame: what has changed at this location while it was watched, newer than any tile
  let asking = 0, copyRun = 0, copyTimer = 0;
  const columnOf = (key) => { const [cx, , cz] = key.split(',').map(Number); return [cx, cz]; };
  const tileOf = (key) => { const [cx, cz] = columnOf(key); return `${Math.floor(cx / TILE)}.${Math.floor(cz / TILE)}`; };
  const mapped = (u) => (u.startsWith('/api/liveview/assets/') ? from(u.slice('/api/liveview'.length)) : u);
  // whether a copy has a tile: it's been filled in that far (src/live/democopy.js whole), or someone has looked there
  const inCopy = (c, tx, tz) => !!c.edits?.[`${tx}.${tz}`] || Math.max(...[tx, tz].map((t) => Math.max(-t * TILE, t * TILE + TILE - 1))) * 16 <= c.radius + (VIEW_CHUNKS - 1) * 16;
  const height = () => Math.floor(lv.camera.position.y / 16);
  // Whether the ground of a chunk is still on its way: its tile, or what a server without tiles sends (its "pending").
  let toCome = 0;
  function coming(cx, cz) {
    const source = ground();
    if (showing !== 'copy' || !source) return !!seat?.live && toCome > 0;
    const tx = Math.floor(cx / TILE), tz = Math.floor(cz / TILE);
    return inCopy(source, tx, tz) && !tiles.get(`${tx}.${tz}`)?.here;
  }

  let drawnFrom = 0; // which copy (v) the tiles here are of
  function showCopy() {
    clearTimeout(copyTimer);
    if (place.copy) settleAt({ x: place.copy.x, y: place.copy.y, z: place.copy.z, radius: place.copy.radius });
    const c = kept || placed ? ground() : null; // (without knowing where to look from there's nothing to show)
    lv.setCameraDimension(place.dimension || 'minecraft:overworld');
    const was = showing;
    if (showing !== 'copy' || (c && c.v !== drawnFrom)) {
      showing = 'copy';
      drawnFrom = c?.v ?? 0;
      copyRun++;
      tiles.clear();
      lv.alone();
      if (was !== 'none' && c) lv.queueSection(async () => { for (const key of lv.sections.keys()) stale.add(key); });
    }
    if (!c) {
      // Someone who was on the real server until now keeps the ground they have, as it was: better than an empty sky.
      if (seat && !seat.live && was === 'none') { lv.queueSection(async () => { lv.clearSections(); stale.clear(); }); say('This location isn’t in the copy yet'); }
      return;
    }
    lv.queueSection(() => lv.loadAtlas(c.atlas)); // the textures this copy was made with, which needn't be the next one's
    loadTiles();
  }
  // Draws section frames, as they'd come from the relay: u8 kind 1, u32 length, frame, each.
  function feed(buffer) {
    feeding = true;
    lv.readBatch(buffer);
    feeding = false;
  }
  function feedFrames(frames) {
    const out = new Uint8Array(frames.reduce((n, f) => n + 5 + f.length, 0)), view = new DataView(out.buffer);
    let at = 0;
    for (const f of frames) { out[at] = 1; view.setUint32(at + 1, f.length); out.set(f, at + 5); at += 5 + f.length; }
    if (frames.length) feed(out.buffer);
  }
  // Sections that changed on the real server: drawn over the tiles that are here, and kept for those that come later.
  function takeChanges(buffer) {
    const view = new DataView(buffer), now = [];
    for (let at = 0; at + 5 <= buffer.byteLength;) {
      const length = view.getUint32(at + 1);
      if (view.getUint8(at) === 1 && at + 5 + length <= buffer.byteLength) {
        const key = `${view.getInt32(at + 7)},${view.getInt32(at + 15)},${view.getInt32(at + 11)}`;
        const frame = new Uint8Array(buffer.slice(at + 5, at + 5 + length));
        changed.delete(key);
        changed.set(key, frame);
        if (tiles.get(tileOf(key))?.here) now.push(frame);
      }
      at += 5 + length;
    }
    while (changed.size > 4000) changed.delete(changed.keys().next().value);
    feedFrames(now);
  }
  // The relay says whether the ground comes from the tiles, and how often each has changed (their addresses).
  async function newState() {
    try {
      const now = await (await fetch(from(''))).json();
      if (now.places?.length) Object.assign(state, { may: now.may, places: state.places.map((p) => Object.assign(p, now.places.find((x) => x.id === p.id))) });
    } catch { /* asked again with the next one */ }
  }
  // Someone on the copy of a location that has none yet, or had its copy made again since this page was loaded
  let askedAt = 0;
  async function lookAgain() {
    if (seat?.live || performance.now() - askedAt < 20_000) return;
    askedAt = performance.now();
    const at = place, was = at.copy?.v;
    await newState();
    if (place !== at || seat?.live || at.copy?.v === was) return;
    land = null;
    showCopy();
  }
  function onTiles(m) {
    if (m.place !== place.id) return;
    kept = !!m.v;
    if (!kept) return;
    land = { v: m.v, atlas: m.atlas, radius: m.radius, edits: m.edits };
    clearTimeout(copyTimer);
    changed.clear(); // what isn't in the tiles yet follows this
    if (drawnFrom === m.v) for (const [id, t] of tiles) if (t.n < (m.edits[id] || 0)) t.old = true;
    showCopy();
  }
  // Some tiles have another number: something in them changed, or they're in the copy now. Those near here needn't be asked for: what's
  // in them was sent as it happened, to this height at least. (What has changed again since follows this.)
  function onEdits(m) {
    if (m.place !== place.id || !land) return;
    const at = lv.camera.position;
    for (const [id, n] of Object.entries(m.edits)) {
      land.edits[id] = n;
      for (const key of [...changed.keys()]) if (tileOf(key) === id) changed.delete(key);
      const t = tiles.get(id);
      if (!t) continue;
      const [tx, tz] = id.split('.').map(Number);
      const far = Math.max(...[[tx, at.x], [tz, at.z]].map(([i, p]) => { const c = Math.floor(p / 16); return Math.max(Math.abs(i * TILE - c), Math.abs(i * TILE + TILE - 1 - c)); }));
      if (!t.here || far > SENT_CHUNKS) t.old = true;
      else { t.n = n; t.y ??= height(); }
    }
  }
  // Asks for what's around the camera and lets go of what's far behind it. Looked at again as the camera moves.
  function loadTiles() {
    const source = ground();
    if (showing !== 'copy' || !source || !looking || !placed) return;
    const at = lv.camera.position, run = copyRun, { v } = source, y = height();
    const near = (tx, tz) => {
      const dx = Math.max(tx * 64 - at.x, 0, at.x - (tx * 64 + 64)), dz = Math.max(tz * 64 - at.z, 0, at.z - (tz * 64 + 64));
      return Math.hypot(dx, dz);
    };
    const reach = VIEW_CHUNKS * 16;
    const want = [];
    for (let tx = Math.floor((at.x - reach) / 64); tx * 64 <= at.x + reach; tx++) {
      for (let tz = Math.floor((at.z - reach) / 64); tz * 64 <= at.z + reach; tz++) {
        const d = near(tx, tz), id = `${tx}.${tz}`, had = tiles.get(id);
        // (gone up or down since: there may be more in it than was sent)
        if (d > reach || (had && !((had.old || (had.y != null && Math.abs(y - had.y) > SENT_CHUNKS - VIEW_CHUNKS)) && had.here))) continue;
        if (inCopy(source, tx, tz)) want.push([d, tx, tz]);
        else if (kept) {
          // nobody has been here: it all comes from the server
          tiles.set(id, { here: true, n: 0 });
          feedFrames([...changed].filter(([key]) => tileOf(key) === id).map(([, frame]) => frame));
        }
      }
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, tx, tz] of want.slice(0, Math.max(0, TILES_AT_ONCE - asking))) {
      const id = `${tx}.${tz}`, n = source.edits?.[id] || 0, tile = { here: false, n };
      tiles.set(id, tile);
      asking++;
      fetch(from(`/copy/${place.id}/${v}/${id}${n ? `.${n}` : ''}`)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status)))).then((buffer) => {
        if (run !== copyRun) return;
        tile.here = true;
        // what's drawn here already goes unless it's in this one (nothing is said of a section that has nothing in it)
        lv.queueSection(async () => { if (run === copyRun) for (const key of lv.sections.keys()) if (tileOf(key) === id) stale.add(key); });
        feed(buffer);
        feedFrames([...changed].filter(([key]) => tileOf(key) === id).map(([, frame]) => frame));
        lv.queueSection(async () => { if (run === copyRun) for (const key of [...stale]) if (tileOf(key) === id) { stale.delete(key); lv.dropSection(key); } });
      }).catch((err) => { if (err.message === '404') lookAgain(); if (run === copyRun) setTimeout(() => { if (tiles.get(id) === tile) tiles.delete(id); }, 5000); })
        .finally(() => { asking--; loadTiles(); });
    }
    for (const id of [...tiles.keys()]) {
      const [tx, tz] = id.split('.').map(Number);
      if (tiles.get(id).here && near(tx, tz) > reach + 80) {
        tiles.delete(id);
        lv.queueSection(async () => { if (run === copyRun) for (const key of [...lv.sections.keys()]) if (tileOf(key) === id) lv.dropSection(key); });
      }
    }
  }

  /* ---------------- the line ---------------- */
  let socket = null, token = '', dialed = 0, wait = 1000, activeAt = 0;
  let resting = false, touchedAt = performance.now(); // nobody has touched the page for a while
  const send = (m) => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(m)); };

  function connect() {
    if (socket || !looking || resting) return;
    clearTimeout(dialed);
    pill('Connecting', 'wait');
    const url = new URL(from('/ws', { place: place.id, token, tiles: 2 }), location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    const asked = place;
    ws.binaryType = 'arraybuffer';
    socket = ws;
    ws.addEventListener('open', () => { if (place !== asked && socket === ws) send({ type: 'place', id: place.id }); });
    ws.addEventListener('message', (e) => {
      if (socket !== ws) return;
      if (typeof e.data !== 'string') {
        if (!seat?.live) return;
        if (kept) takeChanges(e.data);
        lv.readBatch(e.data);
        return;
      }
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      wait = 1000;
      if (m.type === 'token') token = m.token;
      else if (m.type === 'offer') send({ type: 'take' });
      else if (m.type === 'seats') { used = m.used; paint(); }
      else if (m.type === 'tiles') onTiles(m);
      else if (m.type === 'edits') onEdits(m);
      else if (m.type === 'changed') onChanged(m.state);
      else if (m.type === 'seat' && m.live) goLive(ws, m);
      else if (m.type === 'seat') goCopy(m.why);
    });
    ws.addEventListener('close', (e) => {
      if (socket !== ws) return;
      socket = null;
      goCopy(e.code === 4429 ? 'full' : 'lost');
      if (looking) dialed = setTimeout(connect, wait);
      wait = Math.min(60_000, wait * 2);
    });
  }
  function letGo(why = 'lost') {
    const ws = socket;
    socket = null;
    token = '';
    clearTimeout(dialed);
    if (ws) try { ws.close(1000, 'left'); } catch { /* closed already */ }
    if (seat) goCopy(why);
  }

  // On the real server. The ground stays the copy's, kept up to date (onTiles); or, with an older mod, the server's own world
  // comes in over what's there (terrain is in the same place in both), and what's left of the copy goes once all of it has.
  function goLive(ws, m) {
    seat = { live: true };
    used = m.used;
    accept = false;
    lv.use(ws);
    pill('Live', 'up', '');
    say(''); // what the copy didn't have
    clearTimeout(copyTimer);
    if (showing === 'none') copyTimer = setTimeout(() => { if (showing === 'none') showCopy(); }, WAIT_LIVE_MS);
    paint();
    paintNotes();
  }
  function goCopy(why) {
    const same = seat && !seat.live;
    seat = { live: false, why };
    accept = false;
    lv.use(null);
    if (kept) lv.alone(); // the ground stays, the players and animals go
    kept = false;
    changed.clear(); // (all of it will be in the tiles)
    pill('Cached', 'wait', paused());
    if (!same || showing !== 'copy') showCopy();
    paint();
    paintNotes();
  }
  let doneAt = 0;
  function onHello(m) {
    if (!seat?.live || !m.demo) return;
    if (kept) {
      settleAt(m.demo);
      lv.sendCamera(true);
      loadTiles();
      return;
    }
    lv.setCameraDimension(place.dimension || 'minecraft:overworld');
    accept = true;
    doneAt = 0;
    clearTimeout(copyTimer);
    const was = showing;
    showing = 'live';
    copyRun++;
    tiles.clear();
    settleAt(m.demo);
    lv.queueSection(async () => { if (was === 'none') lv.clearSections(); else for (const key of lv.sections.keys()) stale.add(key); });
    lv.sendCamera(true);
  }
  function onStatus(m) {
    if (!seat?.live || kept) return;
    // "pending": how much of the terrain around the camera is still to come. None, twice: what's still the copy's can go.
    toCome = m.pending || 0;
    if (m.pending > 0) doneAt = 0;
    else if (!doneAt) doneAt = performance.now();
    else if (stale.size) lv.queueSection(async () => { for (const key of stale) lv.dropSection(key); stale.clear(); });
  }

  // The server's admins changed the locations, how far they reach or what visitors may do. (On the real server a new hello follows.)
  function onChanged(now) {
    const at = now.places.find((p) => p.id === place.id);
    Object.assign(state, { live: now.live, may: now.may, places: now.places });
    lv.closeScreen();
    if (!may('follow')) lv.stopFollow();
    if (!at) goTo(state.places[0]);
    else {
      const other = at.copy?.v !== place.copy?.v;
      place = at;
      if (!seat?.live) {
        if (middle && at.copy) middle.radius = at.copy.radius;
        if (other) { land = null; if (!at.copy) showing = 'none'; showCopy(); }
      }
    }
    lv.toggleSide(false);
    paintNotes();
  }

  function goTo(next) {
    lv.toggleSide(false);
    if (next === place && placed) { placed = false; settleAt(middle); lv.stopFollow(); lv.sendCamera(true); return; }
    place = next;
    placed = false;
    middle = null;
    accept = false;
    kept = false;
    land = null;
    showing = 'none';
    copyRun++;
    tiles.clear();
    changed.clear();
    lv.alone();
    lv.use(null); // nothing is looked for at the last place while this one's opened
    lv.queueSection(async () => { lv.clearSections(); stale.clear(); });
    lv.setCameraDimension(place.dimension || 'minecraft:overworld');
    send({ type: 'place', id: place.id });
    if (seat?.live) {
      lv.use(socket);
      copyTimer = setTimeout(() => { if (showing === 'none') showCopy(); }, WAIT_LIVE_MS);
    } else showCopy();
    paint();
    lv.canvas.focus({ preventScroll: true });
  }

  /* ---------------- what's around the view ---------------- */
  const pill = (text, state, title = '') => {
    const at = document.getElementById('lv-status-pill');
    document.getElementById('lv-status').textContent = text;
    at.dataset.state = state;
    at.title = title;
  };
  const say = (text) => { document.getElementById('lv-terrain').textContent = text; };
  const REASONS = {
    full: () => L('Live updates are paused: all {n} live spots are taken, and you’re in line for the next.', { n: state.of }),
    two: () => L('Live updates are paused here: your connection already has two live views open.'),
    idle: () => L('Live updates paused while you were away. Move the mouse to go live again.'),
    busy: () => L('Live updates paused because the Minecraft server is busy.'),
  };
  const paused = () => (REASONS[seat?.why] ?? (() => L('Live updates are paused because the Minecraft server can’t be reached.')))();
  function paintNotes() {
    const notes = [el('p', { textContent: L('Visitors can only look. Admins can also run commands, move items and go anywhere.') })];
    if (seat && !seat.live) {
      notes.push(el('p', { className: 'ld-note-copy', textContent: `${paused()} ${L('Until then there are no players or chests.')}` }));
    }
    $('notes').replaceChildren(...notes);
  }
  let mspt = -1;
  function paint() {
    $('tiles').hidden = !seat?.live;
    const now = home.data.now;
    if (seat?.live) {
      $('s-online').textContent = String(now.online);
      $('s-mspt').textContent = mspt >= 0 ? mspt.toFixed(1) : '–';
      $('s-mobs').textContent = String(lv.entityCount());
      $('s-viewers').textContent = L('{n} of {max}', { n: used, max: state.of });
    }
  }
  let listed = '';
  function paintLists() {
    const now = home.data.now;
    const last = now.feed.slice(-12).reverse();
    const sig = JSON.stringify([now.players.map((p) => [p.uuid, Math.floor((now.now - p.since) / 60)]), last.map((m) => m.id)]);
    if (sig === listed) return;
    listed = sig;
    const more = now.players.length - ROWS;
    $('online-sub').textContent = now.players.length ? String(now.players.length) : '';
    $('players').replaceChildren(...(now.players.length ? now.players.slice(0, ROWS).map((p) => el('div', { className: 'ld-who' },
      home.head(p.name, 24), home.playerLink(p.name, p.uuid), el('small', { textContent: L('on for {time}', { time: home.length(now.now - p.since) }) })))
      : [el('div', { className: 'empty', textContent: L('Nobody is online right now') })]),
    ...(more > 0 ? [el('a', { className: 'ld-more', href: `${home.data.base}#/`, textContent: Ln(more, '+{n} more', '+{n} more') })] : []));
    $('feed').replaceChildren(...(last.length ? last.map((m) => el('div', { className: 'lv-feed-row' },
      el('time', { textContent: home.clock(m.ts / 1000) }), el('div', { className: 'log-msg' }, ...home.lineParts(m)))) : [el('div', { className: 'empty', textContent: L('Nothing has happened yet') })]));
  }

  // the game's chat in the view: what's said while someone watches
  let newest = Math.max(0, ...home.data.now.chat.map((m) => m.id));
  function chatLines(messages) {
    for (const m of messages) {
      if (m.id <= newest) continue;
      newest = m.id;
      const line = el('div', {}, ...home.lineParts(m)).textContent;
      const talk = m.kind === 'chat' || m.kind === 'say';
      lv.pushChat(lv.plain(talk ? `<${m.name || 'Server'}> ${m.text}` : line, talk ? -1 : 0xFFFF55));
    }
  }

  /* ---------------- the renderer ---------------- */
  window.MCS_LIVE_DEMO = {
    TIME: 5000, // a copy is always in the late morning
    url: (u) => (typeof u === 'string' ? mapped(u) : u),
    onSection: (key) => { stale.delete(key); },
    cloudsAt: () => (middle ? middle.y + 70 : 192),
    keepInside, onFrame, onHello, may, coming,
    where(p, dimension) {
      const at = place.from;
      return at && may('coordinates') ? `${[p.x + at[0], p.y + at[1], p.z + at[2]].map((n) => Math.floor(n)).join(' ')}, ${dimension}` : dimension;
    },
    onStatus: (m) => { mspt = Number(m.mspt); onStatus(m); },
    placeName: () => place.name,
    takesTerrain: () => feeding || accept,
    onGone: (player, followed) => {
      if (!player || !followed) return;
      lv.stopFollow();
      lv.toast(`${player.name || 'That player'} left this location, so you stopped following.`);
    },
    paint: () => paint(),
    mayTalk() {
      const c = home.chat();
      if (c.state !== 'ok') lv.toast(c.why || c.hint || 'The server isn’t connected right now.', true);
      else document.getElementById('lv-chat-input').placeholder = `${c.hint}. Esc closes.`;
      return c.state === 'ok';
    },
    say: (text) => home.say(text),
    paintPlaces: (host) => host.replaceChildren(...state.places.map((p) => {
      const there = p === place, can = seat?.live || p.copy;
      const b = el('button', { type: 'button', className: 'ld-place', disabled: !can },
        el('span', { textContent: p.name }), ...(there ? [el('small', { textContent: 'You’re here' })] : !can ? [el('small', { textContent: 'Only live for now' })] : []));
      b.setAttribute('aria-current', String(there));
      b.addEventListener('click', () => goTo(p));
      return b;
    })),
  };
  try {
    ({ parts: lv } = await import('/js/dashboard/liveview.js'));
  } catch (err) {
    console.error('Liveview:', err);
    document.getElementById('lv-stage').replaceChildren(el('div', { className: 'ld-fail', textContent: 'The 3D view needs WebGL, which this browser has switched off. The rest of the page works without it.' }));
  }
  if (lv) {
    lv.alone();
    buildBarrier();
    document.getElementById('lv-stage').classList.add('ld-ready');
    setInterval(() => { if (looking) { loadTiles(); if (seat && !seat.live && !place.copy) lookAgain(); } }, 400);
  }
  paintNotes();
  paintLists();
  home.onNow = (n) => {
    if (lv && looking) chatLines(n.chat); else newest = Math.max(newest, ...n.chat.map((m) => m.id));
    paintLists();
    if (lv) paint();
  };
  if (!lv) return;

  /* ---------------- only while someone's looking ---------------- */
  let onScreen = false, nearby = false, awayTimer = 0;
  const stage = document.getElementById('lv-stage');
  function look() {
    const now = !document.hidden && (onScreen || document.fullscreenElement === stage);
    if (now !== looking) {
      looking = now;
      lv.draw(now);
      if (now) { touchedAt = performance.now(); resting = false; connect(); }
    }
    clearTimeout(awayTimer);
    if (!now && socket) awayTimer = setTimeout(() => letGo('idle'), document.hidden ? HIDDEN_MS : nearby ? AWAY_MS : FAR_MS);
  }
  // (nearby: within a screen's height of it)
  new IntersectionObserver((es) => { nearby = es.at(-1).isIntersecting; look(); }, { rootMargin: '100% 0px' }).observe(stage);
  new IntersectionObserver((es) => { onScreen = es.at(-1).isIntersecting; look(); }, { threshold: 0.15 }).observe(stage);
  document.addEventListener('visibilitychange', look);
  document.addEventListener('fullscreenchange', look);
  addEventListener('pagehide', () => letGo());
  // Anything done anywhere on the page counts as being here. After STILL_MS of nothing the place goes to whoever wants it.
  setInterval(() => {
    if (resting || !socket || performance.now() - touchedAt < STILL_MS) return;
    resting = true;
    letGo('idle');
  }, 5000);
  const here = (e) => {
    if (e.type.endsWith('move') && e.type !== 'touchmove' && !e.movementX && !e.movementY) return; // the page moved under the mouse, not the mouse
    touchedAt = performance.now();
    if (resting) { resting = false; connect(); return; }
    if (performance.now() - activeAt < ACTIVE_MS && activeAt && seat?.why !== 'idle') return;
    activeAt = performance.now();
    send({ type: 'active' });
  };
  for (const kind of ['pointerdown', 'pointermove', 'mousemove', 'keydown', 'wheel', 'touchmove']) document.addEventListener(kind, here, { capture: true, passive: true });

  // after a few seconds of looking without touching it: the world is there to be flown around
  const nudge = $('nudge');
  if (matchMedia('(pointer: coarse)').matches) {
    $('nudge-text').textContent = 'Drag to look around, and fly with the stick';
    stage.querySelector('.lv-help').textContent = 'Drag to look around. Hold a block to open it.';
  }
  let nudgeTimer = setInterval(() => { if (looking && lv.sections.size) { clearInterval(nudgeTimer); nudgeTimer = setTimeout(() => { nudge.hidden = false; }, 3500); } }, 500);
  const found = () => { clearInterval(nudgeTimer); clearTimeout(nudgeTimer); if (nudge.hidden) return; nudge.classList.add('gone'); setTimeout(() => { nudge.hidden = true; }, 320); };
  stage.addEventListener('pointerdown', found, { capture: true, once: true });
  stage.addEventListener('keydown', found, { capture: true, once: true });
}
