// What stops a visitor's camera (public/js/dashboard/solid.js): which faces count, sliding along them, and never being stuck.
import { describe, expect, it } from 'vitest';
import { HALF, slide, wallsOf } from '../../public/js/dashboard/solid.js';

// one face: axis, which way it looks, where it is, and from where to where on the next two axes
function face(axis, way, at, a0, a1, b0, b1) {
  const corners = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
  return (way > 0 ? corners : corners.toReversed()).flatMap(([a, b]) => { const p = []; p[axis] = at; p[(axis + 1) % 3] = a; p[(axis + 2) % 3] = b; return p; });
}
const part = (faces, { tint = [255, 255, 255], through = false } = {}) => ({ pos: new Float32Array(faces.flat()), tint: new Uint8ClampedArray(faces.flatMap(() => Array(4).fill([...tint, 255]).flat())), through });
const count = (...parts) => wallsOf(parts).reduce((n, l) => n + l.length / 5, 0);
const world = (...parts) => { const w = wallsOf(parts); return (cx, sy, cz) => (cx || sy || cz ? null : w); };
function go(from, by, walls) {
  const at = { x: from[0], y: from[1], z: from[2] }, step = { x: by[0], y: by[1], z: by[2] };
  slide(at, step, walls);
  return { at, step };
}
const wall = part([face(0, -1, 8, 0, 16, 0, 16)]); // its front looks to -x

describe('blocks that stop the camera', () => {
  it('stops at a wall however fast it comes, and slides along it', () => {
    const { at, step } = go([5, 5, 5], [100, 0, 2], world(wall));
    expect(at.x).toBeCloseTo(8 - HALF, 1);
    expect(at.x).toBeLessThan(8 - HALF);
    expect(at.z).toBe(7);
    expect(step).toEqual({ x: 0, y: 0, z: 2 });
    expect(go([at.x, at.y, at.z], [0.01, 0, 1], world(wall)).at).toEqual({ x: at.x, y: 5, z: 8 });
  });
  it('lets out whoever is behind it or right up against it', () => {
    expect(go([9, 5, 5], [-5, 0, 0], world(wall)).at.x).toBe(4);
    expect(go([7.95, 5, 5], [-1, 0, 0], world(wall)).at.x).toBeCloseTo(6.95);
    expect(go([7.95, 5, 5], [1, 0, 0], world(wall)).at.x).toBe(7.95);
  });
  it('works every way, and across the edge of a section', () => {
    for (const axis of [0, 1, 2]) for (const way of [-1, 1]) {
      const from = [8, 8, 8], by = [0, 0, 0];
      by[axis] = -way * 12;
      const { at } = go(from, by, world(part([face(axis, way, way > 0 ? 2 : 14, 0, 16, 0, 16)])));
      expect(Object.values(at)[axis]).toBeCloseTo(way > 0 ? 2 + HALF : 14 - HALF, 1);
    }
    // a floor whose top is the top of the section below
    const below = wallsOf([part([face(1, 1, 16, 0, 16, 0, 16)])]);
    expect(go([5, 1, 5], [0, -5, 0], (cx, sy, cz) => (sy === -1 && !cx && !cz ? below : null)).at.y).toBeCloseTo(HALF, 1);
  });
  it('goes through a doorway one block wide', () => {
    const door = world(part([face(0, -1, 8, 0, 16, 0, 5), face(0, -1, 8, 0, 16, 6, 16)]));
    expect(go([5, 5, 5.5], [6, 0, 0], door).at.x).toBe(11);
    expect(go([5, 5, 5.1], [6, 0, 0], door).at.x).toBeLessThan(8);
  });
  it('takes no notice of plants, crops, torches, vines, fire and water', () => {
    const slant = [0, 0, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0];
    expect(count(part([slant]))).toBe(0);
    for (const into of [0.25, 0.75, 7 / 16, 9 / 16, 0.05, 0.95]) expect(count(part([face(0, 1, 3 + into, 4, 5, 6, 7), face(2, -1, 3 + into, 4, 5, 6, 7)]))).toBe(0);
    expect(count(part([face(0, 1, 3, 4, 5.4, 6, 7)]))).toBe(0);
    expect(count(part([face(1, 1, 3, 4, 5, 6, 7)], { tint: [63, 118, 228], through: true }))).toBe(0);
  });
  it('stops at glass, panes, doors, slabs and cactuses', () => {
    expect(count(part([face(1, 1, 3, 4, 5, 6, 7)], { tint: [128, 128, 128], through: true }))).toBe(1); // stained glass, in shade
    expect(count(part([face(0, 1, 3 + 7 / 16, 4, 5, 6, 6 + 7 / 16), face(0, 1, 3 + 3 / 16, 4, 5, 6, 7), face(0, 1, 3, 4, 4.5, 6, 7), face(0, 1, 3 + 1 / 16, 4, 5, 6, 7)]))).toBe(4);
  });
});
