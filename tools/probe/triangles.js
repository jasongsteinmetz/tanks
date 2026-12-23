// How many triangles each part of the scene has, and what one frame draws.
(async () => {
  const T = window.tanks;
  const { stage } = T.game.view;
  const info = stage.renderer.info.render;
  const out = { drawn: [info.triangles, info.drawCalls], parts: [], lights: [] };
  const walk = (o, depth, path) => o.children.forEach((c, i) => {
    if (!c.visible) return;
    const name = `${path}/${c.name || c.type}${i}`;
    let t = 0;
    c.traverse((m) => {
      if (!m.isMesh || !m.visible) return;
      const g = m.geometry;
      t += (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3 * (m.isInstancedMesh ? m.count : g.isInstancedBufferGeometry ? g.instanceCount : 1);
    });
    out.parts.push([name, Math.round(t), c.castShadow]);
    if (depth > 0 && t > 40000) walk(c, depth - 1, name);
  });
  walk(stage.scene, 2, '');
  out.parts.sort((a, b) => b[1] - a[1]);
  out.parts.length = Math.min(out.parts.length, 40);
  stage.scene.traverse((o) => o.isLight && o.castShadow && out.lights.push([o.type, o.intensity, o.shadow.mapSize.x, o.shadow.autoUpdate, o.shadow.needsUpdate]));
  return out;
})()
