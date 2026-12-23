// Forces the automatic resolution step on every frame and counts frames that would be shown empty.
(async () => {
  const { stage } = window.tanks.view;
  const canvas = stage.renderer.domElement;
  const small = new OffscreenCanvas(16, 9).getContext('2d', { willReadFrequently: true });
  const out = { frames: 0, empty: 0, sizes: 0 };
  const end = performance.now() + 9000;
  let last = window.tanks.frames, width = 0;
  while (performance.now() < end) {
    stage.hold = 0;
    stage.frameAvg = stage.auto > 0.7 ? 1000 : 1;
    if (stage.auto < 0.7) stage.auto = 1;
    await new Promise((r) => requestAnimationFrame(r));
    if (window.tanks.frames === last) continue;
    last = window.tanks.frames;
    small.clearRect(0, 0, 16, 9);
    small.drawImage(canvas, 0, 0, 16, 9);
    const d = small.getImageData(0, 0, 16, 9).data;
    let alpha = 0;
    for (let i = 3; i < d.length; i += 4) alpha += d[i];
    out.frames++;
    if (alpha === 0) out.empty++;
    if (canvas.width !== width) { width = canvas.width; out.sizes++; }
  }
  return JSON.stringify(out);
})()
