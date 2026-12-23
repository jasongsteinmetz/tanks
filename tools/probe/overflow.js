// Provokes pixels that are too bright for the picture format and counts frames that turn black.
(async () => {
  const { view } = window.tanks;
  const canvas = window.tanks.view.stage.renderer.domElement;
  const small = new OffscreenCanvas(32, 18).getContext('2d', { willReadFrequently: true });
  const out = { frames: 0, black: 0, blackCells: 0, means: [] };
  const end = performance.now() + 14000;
  let last = window.tanks.frames;
  while (performance.now() < end) {
    await new Promise((r) => requestAnimationFrame(r));
    if (window.tanks.frames === last) continue;
    last = window.tanks.frames;
    small.drawImage(canvas, 0, 0, 32, 18);
    const d = small.getImageData(0, 0, 32, 18).data;
    let sum = 0, dark = 0;
    for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; sum += v; if (v === 0) dark++; }
    const mean = Math.round(sum / (d.length / 4) / 3);
    out.frames++;
    out.blackCells += dark;
    if (mean < 3) out.black++;
    out.means.push(mean);
    const c = view.stage.camera.position;
    if (out.frames % 3 === 1) view.lights.flash(c.x + 2, c.y - 3, c.z - 14, 0xffc080, 3e7, 60, 1.2);
  }
  out.means = out.means.join(' ');
  return JSON.stringify(out);
})()
