// Rebuilds the city and adds up what each kind of piece costs, and how much of it is tiny.
(async () => {
  const [{ PieceBins }, { City }, { FaceBins }] = await Promise.all(['pieces', 'city', 'facade'].map((n) => import(`/src/client/gfx/${n}.ts`)));
  const T = window.tanks;
  const tally = new Map();
  const place = PieceBins.prototype.place;
  let world;
  PieceBins.prototype.place = function (t, m, id, paint, rnd) {
    const g = t.geometry;
    const kind = world.solids[id]?.kind ?? (id === world.solids.length + world.buildings.length ? 'rubble' : 'shell');
    const e = tally.get(kind) ?? { n: 0, tris: 0, small: 0 };
    if (g.userData.small === undefined) {
      // Pieces joined by shared corners belong together.
      const p = g.getAttribute('position');
      const root = new Map(), up = [];
      const find = (i) => { while (up[i] !== i) i = up[i]; return i; };
      const ids = [];
      for (let i = 0; i < p.count; i++) {
        const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
        if (!root.has(k)) { root.set(k, up.length); up.push(up.length); }
        ids.push(root.get(k));
      }
      const order = g.index ? [...g.index.array] : ids.map((_, i) => i);
      for (let i = 0; i < order.length; i += 3) { const a = find(ids[order[i]]); up[find(ids[order[i + 1]])] = a; up[find(ids[order[i + 2]])] = a; }
      const box = new Map();
      ids.forEach((q, i) => { const r = find(q); const b = box.get(r) ?? [9e9, 9e9, 9e9, -9e9, -9e9, -9e9]; const v = [p.getX(i), p.getY(i), p.getZ(i)]; v.forEach((x, k) => { b[k] = Math.min(b[k], x); b[k + 3] = Math.max(b[k + 3], x); }); box.set(r, b); });
      let small = 0;
      for (let i = 0; i < order.length; i += 3) { const b = box.get(find(ids[order[i]])); const s = [b[3] - b[0], b[4] - b[1], b[5] - b[2]].sort((x, y) => y - x); if (s[0] < 0.6 || s[1] < 0.12) small++; }
      g.userData.small = small;
    }
    e.n++;
    e.tris += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    e.small += g.userData.small;
    tally.set(kind, e);
  };
  const city = T.view.city ?? Object.values(T.view).find((v) => v instanceof City);
  world = city.world;
  try { new City(world, T.view.surfaces, { add: () => ({}) }); } catch (e) { return String(e.stack); }
  PieceBins.prototype.place = place;
  const rows = [...tally].map(([k, e]) => [k, e.n, e.tris, e.small]).sort((a, b) => b[2] - a[2]);
  return rows.slice(0, 24).map((r) => r.join('\t')).join('\n');
})()
