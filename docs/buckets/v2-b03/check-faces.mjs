// Inspect actual painted pixels at 1x, including inherited colours and filters.
// Keep text labels outside the sampled squares. Run with reduced motion enabled.
import assert from 'node:assert/strict';

export const expressions = ['idle','sleeping','thinking','working','waiting','success','error'];

export async function checkFaces(p, characters, mono, size = 28) {
  const png = await p.screenshot();
  const samples = await p.evaluate(async ({ image, size }) => {
    const bitmap = new Image();
    bitmap.src = 'data:image/png;base64,' + image;
    await bitmap.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const images = new Map();
    return Array.from(document.querySelectorAll('[data-test-face]'), tile => {
      const { x, y, width, height } = tile.getBoundingClientRect();
      const name = tile.dataset.testFace;
      if (width !== size || height !== size || !Number.isInteger(x) || !Number.isInteger(y) ||
          x < 0 || y < 0 || x + size > bitmap.width || y + size > bitmap.height) {
        throw Error(name + ' is not aligned or visible at ' + size + ' px');
      }
      if (tile.getAnimations({ subtree: true }).some(a => a.playState === 'running')) {
        throw Error('Moving in reduced motion mode — ' + name);
      }
      ctx.drawImage(bitmap, x, y, size, size, 0, 0, size, size);
      const key = canvas.toDataURL();
      if (images.has(key)) throw Error(name + ' looks identical to ' + images.get(key));
      images.set(key, name);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      let colour = 0;
      let min = 255, max = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const [r,g,b] = pixels.subarray(i, i + 3);
        if (Math.max(r,g,b) - Math.min(r,g,b) > 25) colour++;
        const luma = 0.2126*r + 0.7152*g + 0.0722*b;
        min = Math.min(min, luma);
        max = Math.max(max, luma);
      }
      return { name, colour, range: Math.round(max - min) };
    });
  }, { image: png.toString('base64'), size });
  assert.deepEqual(samples.map(s => s.name), characters.flatMap(id => expressions.map(e => id + '/' + e)));
  for (const sample of samples) {
    assert.ok(sample.range > 50, 'Faint or blank ' + sample.name);
    if (mono) assert.equal(sample.colour, 0, 'Colour leaked into Mono on ' + sample.name);
  }
  if (!mono) {
    for (const sample of samples.filter(s => /^(bramble|cobalt|mochi)\//.test(s.name))) {
      assert.ok(sample.colour > 40, 'Missing approved colour on ' + sample.name);
    }
  }
  return samples.length;
}
