// Measures loudness before and after the limiter in several situations, in decibels below full scale.
(async () => {
  const T = window.tanks, s = T.sound, c = s.ctx;
  if (c.state !== 'running') await c.resume();
  const taps = {};
  const tap = (name, node) => { const a = c.createAnalyser(); a.fftSize = 32768; node.connect(a); taps[name] = a; };
  tap('out', s.out); tap('all', s.master); tap('world', s.hull); tap('own', s.inside); tap('music', s.score);
  const buf = new Float32Array(32768);
  const db = (v) => (v > 0 ? (20 * Math.log10(v)).toFixed(0) : '-inf');
  const rows = [];
  const listen = async (label, seconds) => {
    const peak = {}, sum = {}, n = {};
    const end = performance.now() + seconds * 1000;
    while (performance.now() < end) {
      await new Promise((r) => setTimeout(r, 400));
      for (const [k, a] of Object.entries(taps)) {
        a.getFloatTimeDomainData(buf);
        for (const v of buf) { peak[k] = Math.max(peak[k] ?? 0, Math.abs(v)); sum[k] = (sum[k] ?? 0) + v * v; }
        n[k] = (n[k] ?? 0) + buf.length;
      }
    }
    rows.push(label.padEnd(18) + Object.keys(taps).map((k) => `${k} ${db(peak[k])}/${db(Math.sqrt(sum[k] / n[k]))}`.padEnd(18)).join(''));
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const scene = (name) => T.link.command({ t: 'scene', name });
  scene('street'); await wait(1500);
  await listen('standing', 4);
  T.input.hold('KeyW', true); await wait(1500); await listen('driving', 4); T.input.hold('KeyW', false);
  scene('street'); await wait(1000);
  T.input.hold('Fire', true); await listen('own gun', 2.5); T.input.hold('Fire', false);
  T.input.hold('Space', true); await listen('machine gun', 2.5); T.input.hold('Space', false);
  scene('firefight'); await wait(800); await listen('firefight', 5);
  T.input.hold('Sight', true); await wait(500); await listen('in the sight', 3); T.input.hold('Sight', false);
  scene('hurt'); await wait(600); await listen('hull critical', 3);
  T.game.director.show('nuke', T.view.stage.camera); await listen('nuclear blast', 9);
  return 'peak/average\n' + rows.join('\n');
})()
