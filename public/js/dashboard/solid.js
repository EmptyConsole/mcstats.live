// Keeps the camera out of blocks, for a Liveview whose visitors may not fly through them (Admin → Liveview → Visitors, "Fly through
// blocks"; liveview.js move). It goes by the faces the world is drawn from, since that's all the page is ever sent: nothing here
// knows what a block is, and the mod needn't say.
//
// A face stops the camera only from its front, the side it's seen from. So the camera slides along walls and floors, and one that
// ends up inside something (a location saved in a wall, a block placed where it was) can always get out.
//
// What the game lets you walk through is told by its shape: flowers and tall grass are crossed at a slant, and crops, torches,
// vines and fire are whole squares standing where no solid block has one. Water is told by its color, since nothing else that can
// be seen through is tinted.
//
// This is for how it feels, not to keep anything secret: the page has the ground on both sides of a wall already.

export const HALF = 0.2; // the camera's box, from its middle: small enough for a doorway or a trapdoor's hole, and more than its near plane needs
const GAP = 0.002; // left between it and a face, more than the positions are rounded by
const AXES = ['x', 'y', 'z'];
const near = (a, b) => Math.abs(a - b) < 0.004;

// Whether an upright face, w wide and h high, `into` its block (0 to 1), is of something you'd walk through.
function passable(w, h, into) {
  if (h > 1.01 && !near(h, Math.round(h))) return true; // fire
  return near(w, 1) && near(h, 1) && ((into > 0.2 && into < 0.8) || near(into, 0.05) || near(into, 0.95)); // crops, torches and portals; vines
}

// A section's faces that stop the camera, from the parts meshing.js made of it: { pos (12 numbers a face), tint (16), through (whether
// it's the part that can be seen through) }. One list for each way a face can look (-x, +x, -y, +y, -z, +z), five numbers each: where it
// is on that axis, and from where to where on the other two, all from the section's corner.
export function wallsOf(parts) {
  const out = [[], [], [], [], [], []];
  for (const { pos, tint, through } of parts) {
    for (let o = 0, t = 0; o < pos.length; o += 12, t += 16) {
      if (through) {
        const most = Math.max(tint[t], tint[t + 1], tint[t + 2]), least = Math.min(tint[t], tint[t + 1], tint[t + 2]);
        if (most - least > most * 0.06 + 2) continue; // water
      }
      const lo = [0, 1, 2].map((k) => Math.min(pos[o + k], pos[o + 3 + k], pos[o + 6 + k], pos[o + 9 + k]));
      const hi = [0, 1, 2].map((k) => Math.max(pos[o + k], pos[o + 3 + k], pos[o + 6 + k], pos[o + 9 + k]));
      const axis = [0, 1, 2].find((k) => hi[k] - lo[k] < 0.001);
      if (axis === undefined) continue; // at a slant
      const a = (axis + 1) % 3, b = (axis + 2) % 3, at = lo[axis];
      if (hi[a] - lo[a] < 0.001 || hi[b] - lo[b] < 0.001) continue;
      if (axis !== 1) {
        const up = axis === 0 ? a : b, along = axis === 0 ? b : a;
        if (passable(hi[along] - lo[along], hi[up] - lo[up], at - Math.floor(at))) continue;
      }
      // which way it looks: across its first two sides
      const side = (i, k) => pos[o + i + k] - pos[o + k];
      const looks = side(3, a) * side(6, b) - side(3, b) * side(6, a);
      out[axis * 2 + (looks > 0 ? 1 : 0)].push(at, lo[a], hi[a], lo[b], hi[b]);
    }
  }
  return out.map((list) => new Float32Array(list));
}

// Moves `at` ({ x, y, z }) by `step`, as far as nothing is in the way, one axis at a time so that it slides along what it meets.
// walls(cx, sy, cz) is a section's wallsOf, or null. What stopped is 0 in `step` afterwards.
export function slide(at, step, walls) {
  for (const axis of [1, 0, 2]) {
    const name = AXES[axis], by = step[name];
    if (!by) continue;
    const way = Math.sign(by), a = (axis + 1) % 3, b = (axis + 2) % 3;
    const mid = [at.x, at.y, at.z];
    const from = mid.map((v) => v - HALF - GAP), to = mid.map((v) => v + HALF + GAP);
    if (way > 0) to[axis] += by; else from[axis] += by;
    const [x0, y0, z0] = from.map((v) => Math.floor(v / 16)), [x1, y1, z1] = to.map((v) => Math.floor(v / 16));
    let room = Math.abs(by);
    for (let cx = x0; cx <= x1; cx++) for (let sy = y0; sy <= y1; sy++) for (let cz = z0; cz <= z1; cz++) {
      const list = walls(cx, sy, cz)?.[axis * 2 + (way > 0 ? 0 : 1)]; // (those looking back at it)
      if (!list) continue;
      const corner = [cx * 16, sy * 16, cz * 16], m = mid[axis] - corner[axis], ma = mid[a] - corner[a], mb = mid[b] - corner[b];
      for (let i = 0; i < list.length; i += 5) {
        const ahead = (list[i] - m) * way;
        if (ahead < 0 || ahead - HALF - GAP >= room) continue;
        if (list[i + 1] >= ma + HALF || list[i + 2] <= ma - HALF || list[i + 3] >= mb + HALF || list[i + 4] <= mb - HALF) continue;
        room = Math.max(0, ahead - HALF - GAP);
      }
    }
    if (room < Math.abs(by)) step[name] = 0;
    at[name] += way * room;
  }
}
