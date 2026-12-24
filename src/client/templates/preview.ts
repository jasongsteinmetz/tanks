// Sample streets for looking at the templates. Only the development server serves this page:
//   /templates.html?view=downtown|homes|styles|materials|europe&region=northeast|midwest|south|southwest|west&light=day|night
// `style=ranch` with view=materials shows one style in every material it comes in.

import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { env } from '../gfx/env.ts';
import { makeSurfaces } from '../gfx/textures.ts';
import { sheetOf, startArt } from './art.ts';
import { templateMaterial } from './material.ts';
import { boxSite, planAll, type Point, ShellBuilder, type Site } from './shell.ts';
import { type Region, type Style, STYLES, type StyleName, type Tags, MATERIALS } from './styles.ts';

const query = new URLSearchParams(location.search);
const view = query.get('view') ?? 'downtown';
const night = query.get('light') === 'night';

const rect = (x: number, z: number, w: number, d: number): Point[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
const sites: Site[] = [];
let region = (query.get('region') ?? 'america') as Region;
const put = (outline: Point[], tags: Tags, style?: StyleName): void => void sites.push({ outline, tags, style, seed: sites.length * 7 + 3 });
let from = [-14, 5, 46];
let to = [0, 9, -30];
/** Wall materials to show instead of the usual ones. */
let forced: readonly string[] = [];

const names = Object.keys(STYLES) as StyleName[];
if (view === 'styles') {
  // `part` shows twelve styles at a time.
  names.slice(Number(query.get('part') ?? 0) * 12).slice(0, 12).forEach((name, i) => {
    const tall = STYLES[name].use === 'office' ? '5' : undefined;
    sites.push({ outline: rect((i % 4) * 27, Math.floor(i / 4) * -34 + 68, 17, 12), tags: { 'building:levels': tall }, style: name, seed: i * 7 + 3, street: [0, 1] });
  });
  [from, to] = [[48, 34, 142], [48, 3, 36]];
} else if (view === 'materials') {
  const name = (query.get('style') ?? 'main-street') as StyleName;
  const s: Style = STYLES[name];
  const walls = s.walls === 'siding' || query.has('all') ? MATERIALS : s.walls.map((w) => `wall-${w}`);
  walls.slice(0, 24).forEach((_, i) => sites.push({ outline: rect((i % 6) * 19, Math.floor(i / 6) * 30, 15, 11), tags: {}, style: name, seed: i, street: [0, 1] }));
  forced = walls;
  [from, to] = [[55, 34, 128], [55, 0, 40]];
} else if (view === 'homes') {
  // Two sides of a suburban street, with everything left to the style picker.
  for (let i = 0; i < 9; i++) {
    for (const s of [-1, 1]) {
      const [w, d] = [13 + ((i * 7 + s) % 5), 10 + ((i * 5 + s) % 4)];
      const x = -96 + i * 24;
      sites.push({ outline: rect(x, s < 0 ? -14 - d : 14, w, d), tags: { building: 'house' }, seed: i * 13 + (s > 0 ? 500 : 0) + Number(query.get('seed') ?? 1), street: [0, -s] });
    }
  }
  [from, to] = [[70, 5, 8], [40, 3.6, -6]];
} else if (view === 'europe') {
  region = 'europe';
  const row = (z: number, d: number, kinds: [StyleName, number][]): void => {
    let x = -48;
    for (const [name, w] of kinds) {
      sites.push(boxSite({ x: x + w / 2, z: z + (sites.length % 3) * 0.4, hx: w / 2, hz: d / 2, angle: ((sites.length % 5) - 2) * 0.012 }, { tags: {}, style: name, seed: sites.length * 5 + 2 }));
      x += w + 0.5;
    }
  };
  row(-16, 14, [['half-timbered', 11], ['old-town', 12], ['half-timbered', 9.5], ['old-town', 11], ['old-town', 13], ['half-timbered', 11], ['old-town', 10], ['half-timbered', 12]]);
  row(12, 13, [['old-town', 12], ['half-timbered', 10], ['old-town', 11], ['half-timbered', 11], ['old-town', 12], ['half-timbered', 11], ['old-town', 12]]);
  put([[-70, -14], [-52, -8], [-54, 4], [-60, 2], [-62, 10], [-76, 5]], {}, 'boulevard');
  [from, to] = [[38, 3.2, -1.2], [-30, 6, -5]];
} else {
  // Downtown blocks with real-looking outlines: corners cut off, courtyards and odd angles.
  put(rect(-46, -30, 14, 18), { building: 'commercial', 'building:levels': '2' }, 'main-street');
  put(rect(-32, -30, 12, 18), { building: 'retail', 'building:levels': '5' }, 'cast-iron');
  put(rect(-20, -30, 15, 18), { building: 'office', 'building:levels': '9', start_date: '1905' }, 'chicago-school');
  put([[-5, -30], [13, -30], [13, -16], [9, -12], [-5, -12]], { building: 'office', height: '62', start_date: '1931' }, 'art-deco');
  put(rect(26, -32, 24, 20), { building: 'warehouse', 'building:material': 'brick', 'building:levels': '4' });
  put([[-40, -72], [-12, -72], [-12, -46], [-26, -46], [-26, -56], [-40, -56]], { building: 'apartments', 'building:levels': '7' }, 'five-over-one');
  put(Array.from({ length: 20 }, (_, i): Point => [6 + 14 * Math.cos((i / 20) * Math.PI * 2), -62 + 12 * Math.sin((i / 20) * Math.PI * 2)]), { building: 'office', 'building:material': 'glass', height: '120' });
  put(rect(28, -80, 26, 30), { building: 'office', height: '96', start_date: '1986' });
  put(rect(-46, 8, 22, 16), { building: 'bank', 'building:levels': '2' }, 'classical-bank');
  put(rect(-22, 8, 13, 15), { building: 'retail', 'building:levels': '1' }, 'one-part-shop');
  put(rect(-8, 8, 14, 15), { building: 'retail', 'building:levels': '2' }, 'midcentury-shop');
  put(rect(8, 8, 20, 18), { building: 'office', 'building:levels': '6' }, 'brutalist');
  put(rect(30, 8, 27, 20), { building: 'parking', 'building:levels': '4' });
  put(rect(66, -32, 40, 24), { building: 'apartments', 'building:levels': '6' }, 'five-over-one');
  [from, to] = [[-52, 3.6, 4], [20, 13, -34]];
}

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, forceWebGL: query.has('gl') });
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = night ? 1.7 : 1.1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
await renderer.init();

const scene = new THREE.Scene();
const sky = new THREE.Scene();
const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 24), new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true }));
const colours = night ? ['#1b2434', '#070a12', '#0a0a0a'] : ['#dfe7ea', '#5f8fc4', '#7d776b'];
const [low, high, ground] = colours.map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color, THREE.Color];
const at = dome.geometry.getAttribute('position');
dome.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(Array.from({ length: at.count }, (_, i) => {
  const h = at.getY(i) / 50;
  return (h < -0.02 ? ground : low.clone().lerp(high, Math.max(0, h) ** 0.6)).toArray();
}).flat()), 3));
sky.add(dome);
const probe = new THREE.PMREMGenerator(renderer);
scene.environment = probe.fromScene(sky).texture;
scene.environmentIntensity = night ? 0.8 : 0.75;
const back = dome.clone();
back.scale.setScalar(12);
scene.add(back);
env.day.value = night ? 0 : 1;

const sun = new THREE.DirectionalLight(night ? '#8fa8d8' : '#ffe9c8', night ? 0.25 : 3.6);
sun.position.set(70, 90, 80);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -130, right: 130, top: 130, bottom: -130, far: 400 });
sun.shadow.normalBias = 0.12;
scene.add(sun);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshStandardMaterial({ color: '#6d6a64', roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const sheets = sheetOf;
const planned = planAll(sites, region, sheets, 24);
planned.forEach(({ plan: p }, i) => {
  if (forced[i]) p.wall = forced[i];
});
// Only the pictures in use are loaded.
const started = performance.now();
const art = startArt(planned.map(({ plan }) => plan));
await art.ready;
const loading = performance.now() - started;
const shells = new ShellBuilder(art.sheet, art.layer);
for (const { site, plan } of planned) shells.add(site, plan);
const { noise } = makeSurfaces();
scene.add(...shells.build(templateMaterial(art.facades, art.walls, noise), templateMaterial(art.roofs, art.walls, noise)));

const camera = new THREE.PerspectiveCamera(view === 'styles' || view === 'materials' ? 40 : 62, 1, 0.1, 2000);
const place = (query.get('from')?.split(',').map(Number) ?? from) as [number, number, number];
const aim = (query.get('to')?.split(',').map(Number) ?? to) as [number, number, number];
camera.position.set(...place);
const controls = new OrbitControls(camera, canvas);
controls.target.set(...aim);
const resize = (): void => {
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();
const frame = (): void => {
  controls.update();
  renderer.render(scene, camera);
};
frame();
if (!query.has('still')) renderer.setAnimationLoop(frame);
Object.assign(window, { preview: { ready: true, backend: (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL', plans: planned.map(({ plan }) => plan), loading, pictures: [art.facades, art.roofs, art.walls].map((p) => p?.bays.length ?? 0), triangles: renderer.info.render.triangles, calls: renderer.info.render.drawCalls } });
