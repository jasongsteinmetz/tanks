// Sample streets for looking at the templates. Only the development server serves this page:
//   /templates.html?view=america|europe|styles&light=day|night

import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { env } from '../gfx/env.ts';
import { makeSurfaces } from '../gfx/textures.ts';
import { loadArt, measure } from './art.ts';
import { templateMaterial } from './material.ts';
import { boxSite, plan, type Point, ShellBuilder, type Site } from './shell.ts';
import { type Region, STYLES, type StyleName, type Tags } from './styles.ts';

const query = new URLSearchParams(location.search);
const view = query.get('view') ?? 'america';
const night = query.get('light') === 'night';

const rect = (x: number, z: number, w: number, d: number): Point[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
const sites: Site[] = [];
let region: Region = 'america';
const put = (outline: Point[], tags: Tags, style?: StyleName): void => void sites.push({ outline, tags, style, seed: sites.length * 7 + 3 });
let from = [-14, 5, 46];
let to = [0, 9, -30];

if (view === 'styles') {
  (Object.keys(STYLES) as StyleName[]).forEach((name, i) => {
    const wide = name === 'metal-shed' || name === 'big-store' ? 24 : 15;
    put(rect((i % 8) * 27, Math.floor(i / 8) * -42, wide, 13), { 'building:levels': name === 'glass-tower' ? '7' : undefined }, name);
  });
  [from, to] = [[100, 42, 112], [100, 6, -14]];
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
  put(rect(-46, -30, 14, 18), { building: 'commercial', 'building:levels': '2' });
  put(rect(-32, -30, 12, 18), { building: 'retail', 'building:levels': '3' });
  put(rect(-20, -30, 15, 18), { building: 'yes', 'building:material': 'brick', 'building:levels': '5' });
  put([[-5, -30], [13, -30], [13, -16], [9, -12], [-5, -12]], { building: 'office', height: '46' });
  put(rect(26, -32, 24, 20), { building: 'warehouse', 'building:material': 'brick', 'building:levels': '4' });
  put([[-40, -72], [-12, -72], [-12, -46], [-26, -46], [-26, -56], [-40, -56]], { building: 'apartments', 'building:levels': '7' });
  put(Array.from({ length: 20 }, (_, i): Point => [6 + 14 * Math.cos((i / 20) * Math.PI * 2), -62 + 12 * Math.sin((i / 20) * Math.PI * 2)]), { building: 'office', 'building:material': 'glass', height: '120' });
  put(rect(28, -80, 26, 30), { building: 'office', height: '88', 'building:material': 'glass' });
  put(rect(-46, 8, 9, 14), { building: 'terrace' });
  put(rect(-37, 8, 9, 14), { building: 'terrace' });
  put(rect(-28, 8, 9, 14), { building: 'terrace' });
  put(rect(30, 10, 11, 9), { building: 'house' });
  put(rect(48, 9, 13, 10), { building: 'detached' });
  put(rect(66, -30, 34, 22), { building: 'industrial' });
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

const sheets = await measure();
const planned = sites.flatMap((s) => {
  const p = plan(s, region, sheets);
  return p ? [{ s, p }] : [];
});
// Only the pictures in use are loaded.
const art = await loadArt(planned.map(({ p }) => p.name));
const shells = new ShellBuilder(art.sheet, art.layer);
for (const { s, p } of planned) shells.add(s, p);
const { noise } = makeSurfaces();
scene.add(...shells.build(templateMaterial(art.walls, noise), templateMaterial(art.roofs, noise)));

const camera = new THREE.PerspectiveCamera(view === 'styles' ? 50 : 62, 1, 0.1, 2000);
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
Object.assign(window, { preview: { ready: true, backend: (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL', plans: planned.map(({ p }) => p), triangles: renderer.info.render.triangles, calls: renderer.info.render.drawCalls } });
