// Starts fleeing cars near the camera until one comes from behind, then lets it pass.
(async () => {
  const T = window.tanks, g = T.game, cam = T.view.stage.camera, rows = [];
  const e = cam.matrixWorld.elements;
  let f;
  for (let i = 0; i < 40; i++) {
    g.director.show('flee', cam);
    f = g.director.fleeing;
    if (f && !f.dead && (f.road.vertical ? -e[10] : -e[8]) * f.way > 0.5) break;
  }
  if (!f) return 'no road near the camera';
  rows.push(`way ${f.way} start ${f.start.toFixed(0)} lane ${f.lane.toFixed(1)} length ${f.length.toFixed(0)} police ${f.police} camera ${cam.position.x.toFixed(0)},${cam.position.z.toFixed(0)}`);
  while (g.director.fleeing === f && f.stopped < 0) {
    const n = T.frames; while (T.frames === n) await new Promise((r) => setTimeout(r, 20));
    const p = f.mesh.position;
    rows.push(`${p.x.toFixed(0)},${p.y.toFixed(1)},${p.z.toFixed(0)}`);
    if (f.went > (window.fleeUntil ?? 62)) break;
  }
  T.speed = 0.02;
  return rows.join(' | ') + ` stopped ${f.stopped}`;
})()
