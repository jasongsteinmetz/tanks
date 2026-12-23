// Adds up the triangles one frame really draws, by camera and by part of the scene.
(async () => {
  const { stage } = window.tanks.view;
  const tally = new Map();
  let on = false;
  stage.scene.children.forEach((top, i) => top.traverse((o) => {
    if (!o.isMesh) return;
    const old = o.onBeforeRender;
    o.onBeforeRender = function (r, s, camera, g, ...rest) {
      if (on) {
        const n = (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3 * (o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1);
        const pass = camera === stage.camera ? 'view' : camera.isOrthographicCamera ? 'moon shadow' : 'headlight shadow';
        const sub = top.children.length > 20 ? `${o.parent === top ? '' : 'inner '}${o.material.type.slice(0, 9)}${o.material.id}${o.castShadow ? '' : ' near'}` : '';
        const k = `${pass} | ${i} ${top.name || top.type}(${top.children.length}) ${sub}`;
        const e = tally.get(k) ?? [0, 0];
        e[0] += n; e[1]++;
        tally.set(k, e);
      }
      return old.call(this, r, s, camera, g, ...rest);
    };
  }));
  const next = async () => { const f = window.tanks.frames; while (window.tanks.frames === f) await new Promise((r) => requestAnimationFrame(r)); };
  await next(); on = true; await next(); on = false;
  const rows = [...tally].sort((a, b) => b[1][0] - a[1][0]);
  const total = rows.reduce((s, r) => s + r[1][0], 0);
  return `total ${Math.round(total)}\n` + rows.slice(0, 26).map(([k, [n, c]]) => `${Math.round(n)}\t${c}\t${k}`).join('\n');
})()
