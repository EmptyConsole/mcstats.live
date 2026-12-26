// What the page draws the ground from (public/js/dashboard/meshing.js build): a section's vertices as the mod sends them, in either
// of its two forms, sorted into what's solid and what can be seen through, with colours and light as bytes.
import { describe, expect, it } from 'vitest';
import { build, FLAGS } from '../../public/js/dashboard/meshing.js';

const cells = { size: 32, count: 2, translucent: new Uint8Array([0, 1, 0, 0]) };
// a floor at y 4 over the whole section: its texture's corner, its colour and its light
const floor = (u, [r, g, b], sky, block) => [[0, 0, 0, 0], [0, 16, 0, 0.5], [16, 16, 0.5, 0.5], [16, 0, 0.5, 0]]
  .map(([x, z, du, dv]) => [x, 4, z, u + du, dv, r, g, b, sky, block]);

function floats(vertices) {
  const raw = new Uint8Array(4 + vertices.length * 40), view = new DataView(raw.buffer);
  view.setUint32(0, vertices.length);
  vertices.flat().forEach((v, i) => view.setFloat32(4 + i * 4, v, true));
  return raw;
}
function compact(vertices) {
  const n = vertices.length, raw = new Uint8Array(4 + n * 15);
  new DataView(raw.buffer).setUint32(0, n);
  vertices.forEach((v, i) => {
    const words = [...v.slice(0, 3).map((c) => (c + 8) * 2048), ...v.slice(3, 5).map((c) => c * 32768)];
    const bytes = [...words.flatMap((w) => [w >> 8, w & 255]), ...v.slice(5, 8).map((c) => Math.round(c * 255)), v[8] * 16, v[9] * 16];
    bytes.forEach((b, k) => { raw[4 + n * k + i] = b; });
  });
  return raw;
}

describe('building a section', () => {
  const vertices = [...floor(0, [1, 0.6, 0], 15, 0), ...floor(0.5, [0.2, 0.4, 1], 7.5, 14)];
  for (const [form, raw, flags] of [['floats', floats(vertices), FLAGS.LIGHT | FLAGS.LITTLE | FLAGS.SHADED], ['compact', compact(vertices), FLAGS.LIGHT | FLAGS.COMPACT | FLAGS.SHADED]]) {
    it(`keeps colours and light in bytes (${form})`, () => {
      const { count, parts: [solid, through], tops } = build(raw, flags, cells);
      expect(count).toBe(8);
      expect([solid.n, through.n]).toEqual([1, 1]);
      expect([...solid.tint.slice(0, 3)]).toEqual([255, 153, 0]);
      expect([...solid.light.slice(0, 2)]).toEqual([240, 0]);
      expect([...through.tint.slice(12, 15)]).toEqual([51, 102, 255]);
      expect([...through.light.slice(12, 14)]).toEqual([120, 224]);
      expect([...solid.pos.slice(6, 9)]).toEqual([16, 4, 16]);
      // what shadows and rain land on
      expect([...tops.slice(0, 5)]).toEqual([0, 0, 16, 16, 4]);
    });
  }
  it('darkens faces itself when the mod hasn’t, and lights them fully when it says nothing of light', () => {
    const raw = floats(floor(0, [1, 1, 1], 0, 0).map((v) => v.slice(0, 8)).reverse()); // (facing down)
    const { parts: [solid] } = build(raw.slice(0, 4 + 4 * 32), FLAGS.LITTLE, cells);
    expect(solid.tint[0]).toBe(128);
    expect([...solid.light.slice(0, 2)]).toEqual([240, 0]);
  });
});
