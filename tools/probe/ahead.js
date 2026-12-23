// Lists the drawn things the centre of the picture passes through, nearest first, and any whose
// bounding sphere is out of view although the line passes through them.
(async () => {
  const T = window.tanks, { stage } = T.view, cam = stage.camera;
  const THREE = await import('/node_modules/.vite/deps/three_webgpu.js').catch(() => import('three/webgpu'));
  cam.updateMatrixWorld();
  const o = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
  const d = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
  const ray = new THREE.Raycaster(o, d, 0.1, 900);
  const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem);
  const rows = [];
  stage.scene.traverse((m) => {
    if (!m.isMesh || m.isInstancedMesh || !m.geometry.attributes.position) return;
    let hidden = false;
    for (let p = m; p; p = p.parent) if (!p.visible) hidden = true;
    const side = m.material.side; m.material.side = 2;
    let hit; try { hit = ray.intersectObject(m, false)[0]; } catch { /* not a normal mesh */ }
    m.material.side = side;
    if (hit) rows.push([hit.distance, `${hit.distance.toFixed(1)} m ${m.name || m.parent?.name || m.material.type} side ${side}${hidden ? ' HIDDEN' : ''}${m.frustumCulled && !f.intersectsObject(m) ? ' CULLED' : ''} n=${hit.face.normal.toArray().map((v) => v.toFixed(1))}`]);
  });
  return rows.sort((a, b) => a[0] - b[0]).slice(0, 14).map((r) => r[1]).join(' | ') + ' cam ' + o.toArray().map((v) => v.toFixed(1));
})()
