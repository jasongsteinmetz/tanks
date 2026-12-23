// Average time between drawn frames, with the resolution held still.
(async () => {
  window.tanks.settings.auto = false;
  const f0 = window.tanks.frames, t0 = performance.now();
  await new Promise((r) => setTimeout(r, 14000));
  const n = window.tanks.frames - f0;
  const info = window.tanks.view.stage.renderer.info.render;
  return JSON.stringify({ frames: n, ms: Math.round((performance.now() - t0) / n), calls: info.drawCalls, triangles: info.triangles });
})()
