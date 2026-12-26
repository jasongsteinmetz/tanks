// Renderer, shadows, screen effects and automatic quality.

import * as THREE from 'three/webgpu';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { motionBlur } from 'three/addons/tsl/display/MotionBlur.js';
import {
  convertToTexture, dot, float, floor, Fn, fract, If, int, length, max, metalness, min, mix, mrt, normalView, output, pass, renderOutput, packNormalToRGB, roughness, sample, saturate, select, screenUV, sin, smoothstep, step, uniform, unpackRGBToNormal, vec2, vec3, vec4,
} from 'three/tsl';
import { MapId } from '../../shared/config.ts';
import { rainIn, Time, Weather } from '../../shared/sky.ts';
import type { World } from '../../shared/world.ts';
import { env } from './env.ts';
import { cloudsOf, lightOf } from './light.ts';
import { lite, repaint } from './lite.ts';
import { setExtraTargets } from './overlay.ts';
import { Motion } from './motion.ts';
import { clearness, photos } from './photos.ts';
import { Reflections } from './reflect.ts';
import { WideShadow } from './shadows.ts';
import { type Loss, note } from '../rescue.ts';

/** -1 is for tablets with small graphics chips. */
export type Quality = -1 | 0 | 1 | 2 | 3;

interface Tier {
  /** Upper limit for the resolution, as a share of the window's own pixels. */
  scale: number;
  shadow: number;
  /** How many lamps may light one place at once. */
  lights: number;
  ao: boolean;
  ssr: boolean;
  blur: boolean;
  /** Points along one side of the picture that holds the shadows of a whole map, or 0. */
  wide: number;
  /** Metal, glass and water mirror the sky, and shade is lit by it. */
  sky: boolean;
  /** Surfaces are drawn with photos. */
  photos: boolean;
  /** Metres around the camera with thick grass, or 0. */
  grass: number;
}

const TIERS: readonly Tier[] = [
  { scale: 0.7, shadow: 0, lights: 2, ao: false, ssr: false, blur: false, wide: 0, sky: false, photos: false, grass: 0 },
  { scale: 0.75, shadow: 0, lights: 4, ao: false, ssr: false, blur: false, wide: 0, sky: false, photos: false, grass: 0 },
  { scale: 1, shadow: 1024, lights: 6, ao: false, ssr: false, blur: false, wide: 0, sky: false, photos: true, grass: 0 },
  { scale: 1, shadow: 2048, lights: 8, ao: true, ssr: true, blur: true, wide: 4096, sky: true, photos: true, grass: 34 },
  { scale: 1.5, shadow: 4096, lights: 12, ao: true, ssr: true, blur: true, wide: 4096, sky: true, photos: true, grass: 52 },
];

/** Share of the plain light from above that is left where the sky itself gives light. */
const SHADE = 0.15;

export const tierOf = (q: Quality): Tier => TIERS[q + 1]!;

export class Stage {
  renderer: THREE.WebGPURenderer;
  /** The graphics chip dropped the picture. Nothing is drawn until `restart`. */
  onLost: (loss: Loss) => void = () => {};
  /** Every surface has to be built again, also those that are not in the scene now. */
  repainted: () => void = () => {};
  /** Name of the graphics chip, as far as the browser tells. */
  chip = '';
  /** Draws and triangles of the last frame. */
  last = [0, 0];
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.12, 1800);
  /** Moonlight normally, and the sky's flashes during storms and blasts. */
  readonly sun = new THREE.DirectionalLight(0x9db4d8, 0.35);
  readonly hemisphere = new THREE.HemisphereLight(0x3c4a63, 0x15110d, 0.42);
  quality: Quality;
  /** Resolution chosen by the automatic scaler, from 0.5 to 1. */
  auto = 1;
  /** 0 outside, 1 in the gunner's sight. */
  readonly sight = uniform(0);
  /** Hot air on the screen: middle, reach in screen heights, and strength. */
  readonly heat = Array.from({ length: 4 }, () => uniform(new THREE.Vector4(0, 0, 1, 0)));
  private readonly aspect = uniform(1.78);
  readonly focusDistance = uniform(60);
  /** Colour, contrast and brightness of the finished picture on high graphics. */
  readonly look = uniform(new THREE.Vector3(1.12, 0.32, 1));
  readonly hurt = uniform(0);
  readonly grain = uniform(1);
  private pipeline: THREE.RenderPipeline | null = null;
  /** Shadows beyond the ones around the camera. */
  wide: WideShadow | null = null;
  /** The sky, blurred for every roughness. */
  private heaven: THREE.RenderTarget | null = null;
  /** Half the width of the ground that the wide shadows cover. */
  private reach = 460;
  private fill = 0.42;
  private mirror: Reflections | null = null;
  private frameAvg = 16;
  private hold = 0;
  private width = 1;
  private height = 1;

  private resized = true;

  constructor(canvas: HTMLCanvasElement, quality: Quality, forceWebGL: boolean) {
    this.quality = quality;
    this.renderer = this.make(canvas, forceWebGL);
    this.scene.add(this.sun, this.sun.target, this.hemisphere);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -70;
    c.right = c.top = 70;
    c.near = 1;
    c.far = 320;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
  }

  get backend(): string {
    return (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
  }

  private make(canvas: HTMLCanvasElement, forceWebGL: boolean): THREE.WebGPURenderer {
    const r = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL, powerPreference: 'high-performance' });
    r.toneMapping = THREE.AgXToneMapping;
    r.toneMappingExposure = this.renderer?.toneMappingExposure ?? 1.9;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    return r;
  }

  async init(): Promise<void> {
    const { renderer } = this;
    await renderer.init();
    let told = false;
    const lost = (api: string, message: string, reason: string): void => {
      if (told || renderer !== this.renderer) return;
      told = true;
      this.onLost({ api, message, reason });
    };
    const usual = renderer.onDeviceLost.bind(renderer) as (info: unknown) => void;
    renderer.onDeviceLost = (info: { api: string; message: string; reason: string | null }) => {
      usual(info);
      lost(info.api, info.message, info.reason ?? '');
    };
    const { device, gl } = renderer.backend as { device?: { lost: Promise<{ message: string; reason: string }>; adapterInfo?: { vendor: string; architecture: string } }; gl?: WebGL2RenderingContext };
    // three.js says nothing when the browser itself ended the device.
    void device?.lost.then((i) => lost('WebGPU', i.message, i.reason));
    if (gl) {
      const names = gl.getExtension('WEBGL_debug_renderer_info');
      this.chip = String(gl.getParameter(names ? names.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    } else this.chip = `${device?.adapterInfo?.vendor ?? ''} ${device?.adapterInfo?.architecture ?? ''}`.trim();
    this.apply();
  }

  /** Draws the same scene with a new renderer. The old one is lost with everything it held. */
  async restart(canvas: HTMLCanvasElement, quality: Quality, forceWebGL: boolean): Promise<void> {
    const { lighting } = this.renderer;
    // These belong to the old renderer, which can no longer be asked to clean up.
    this.pipeline = this.scoped = null;
    this.mirror = null;
    this.heaven = null;
    this.scene.environment = null;
    this.scene.traverse((o) => {
      const { shadow } = o as THREE.DirectionalLight;
      if (shadow?.map) shadow.map = null;
    });
    this.quality = quality;
    this.auto = 1;
    this.frameAvg = 16;
    this.renderer = this.make(canvas, forceWebGL);
    this.renderer.lighting = lighting;
    await this.init();
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.auto = 1;
    this.apply();
  }

  private apply(): void {
    const t = tierOf(this.quality);
    lite.far = this.quality <= 0;
    const [plain, real] = [this.quality < 0, t.photos && photos.ready];
    const fine = this.quality > 1;
    if (real) clearness([1, 4, 8][this.quality - 1] ?? 1);
    if (lite.on !== plain || photos.on !== real || (real && photos.fine !== fine)) {
      lite.on = plain;
      photos.on = real;
      photos.fine = fine;
      repaint(this.scene);
      this.repainted();
    }
    this.sun.castShadow = t.shadow > 0;
    const { shadow } = this.sun;
    if (t.shadow > 0 && (shadow.mapSize.x !== t.shadow || !!t.wide !== !!this.wide)) {
      shadow.mapSize.set(t.shadow, t.shadow);
      // Tells the materials that they have to look for their shadows again.
      this.sun.dispose();
      shadow.map = null;
      this.wide = t.wide ? new WideShadow(this.sun, this.scene, t.wide) : null;
      (shadow as { shadowNode: THREE.Node | null }).shadowNode = this.wide;
      this.wide?.cover(this.reach, env.sunDir.value);
    }
    this.style();
    if (!t.sky) this.reflectSky(null);
    this.hemisphere.intensity = this.fill * (t.sky ? SHADE : 1);
    this.pipeline?.dispose();
    this.scoped?.dispose();
    this.mirror?.dispose();
    this.mirror = null;
    this.pipeline = this.compose(t);
    this.resize(this.width, this.height);
  }

  /** Sunny days are strong in colour and contrast, and nights soft. Low graphics keep their plainer picture. */
  private style(): void {
    const { photos: rich } = tierOf(this.quality);
    const [day, bright] = [env.day.value, env.cloud.value < 0.5];
    if (!rich) this.look.value.set(1.12, 0.32, 1);
    else if (day) this.look.value.set(bright ? 1.24 : 1.18, bright ? 0.72 : 0.58, bright ? 1.05 : 1.08);
    else this.look.value.set(1.2, 0.46, 1.06);
  }

  /** Shows the photos that have arrived since the quality was chosen. */
  usePhotos(): void {
    if (this.pipeline && tierOf(this.quality).photos && photos.ready && !photos.on) this.apply();
  }

  get mirrorsSky(): boolean {
    return tierOf(this.quality).sky;
  }

  /** Lights everything with a scene that holds nothing but the sky, or with none. */
  reflectSky(sky: THREE.Scene | null): void {
    const old = this.heaven;
    this.heaven = null;
    if (sky) {
      const maker = new THREE.PMREMGenerator(this.renderer);
      this.heaven = maker.fromScene(sky, 0, 0.1, 100, { size: 128 });
      maker.dispose();
    }
    this.scene.environment = this.heaven?.texture ?? null;
    this.scene.environmentIntensity = 0.7;
    old?.dispose();
  }

  /** The picture through the gunner's sight, where only the target is sharp. */
  private scoped: THREE.RenderPipeline | null = null;
  /** Draws the scene itself. Its targets decide which shaders are needed. */
  private scenePass: ReturnType<typeof pass> | null = null;

  private compose(t: Tier): THREE.RenderPipeline {
    const { camera } = this;
    const scenePass = (this.scenePass = pass(this.scene, camera));
    const rich = t.ao || t.ssr || t.blur;
    setExtraTargets(rich);
    // A mirror-like puddle can reflect a flash with endless brightness. One such pixel would
    // spread through the bloom and black out the picture, so every surface is limited before
    // smoke or rain is blended over it. The comparison also turns invalid numbers into black.
    const sane = (c: THREE.Node<'vec3'>): THREE.Node<'vec3'> => {
      const one = (v: THREE.Node<'float'>): THREE.Node<'float'> => select(v.greaterThan(0), min(v, 48), 0) as unknown as THREE.Node<'float'>;
      return vec3(one(c.r), one(c.g), one(c.b));
    };
    const limited = vec4(sane(output.rgb), saturate(output.a));
    if (!rich) scenePass.setMRT(mrt({ output: limited }));
    else {
      const targets = mrt({ output: limited, normal: packNormalToRGB(normalView), info: vec4(roughness, metalness, 0, 1), velocity: new Motion() as unknown as THREE.Node });
      // Smoke and rain must leave the values of the surface behind them alone.
      for (const name of ['normal', 'info', 'velocity']) targets.setBlendMode(name, new THREE.BlendMode(THREE.NormalBlending));
      scenePass.setMRT(targets);
      for (const name of ['normal', 'info']) scenePass.getTexture(name).type = THREE.UnsignedByteType;
    }
    const beauty = scenePass.getTextureNode('output');
    let color: THREE.Node<'vec4'> = vec4(sane(beauty.rgb), 1);
    if (rich) {
      const depth = scenePass.getTextureNode('depth');
      const packed = scenePass.getTextureNode('normal');
      const normal = sample((uv) => unpackRGBToNormal(packed.sample(uv)));
      const info = scenePass.getTextureNode('info');
      if (t.ao) {
        const shade = ao(depth, normal, camera);
        shade.resolutionScale = 0.5;
        shade.radius.value = 0.9;
        color = vec4(color.rgb.mul(mix(float(1), shade.getTextureNode().r, 0.85)), 1);
      }
      if (t.ssr) {
        this.mirror = new Reflections(beauty as never, depth as never, normal as never, info as never);
        // Grazing views of wet ground reflect the most.
        const view = normal.sample(screenUV).z;
        const fresnel = float(0.04).add(float(0.96).mul(saturate(float(1).sub(view)).pow(5)));
        const wet = smoothstep(0.55, 0.05, info.r);
        // The air between the eye and the surface swallows reflections like everything else.
        const clear = scenePass.getViewZNode().mul(env.fogDensity).exp();
        const image = this.mirror.node();
        const share = fresnel.mul(wet).mul(clear);
        // What the picture itself shows takes the place of the sky that the surface already mirrors.
        color = vec4(color.rgb.mul(float(1).sub(saturate(share.mul(image.a)))).add(sane(image.rgb).mul(share).mul(1.15)), 1);
      }
      if (t.blur) {
        // Kept short, so that nothing smears when the picture is slow.
        const v = scenePass.getTextureNode('velocity').xy.mul(0.45);
        color = motionBlur(convertToTexture(color), v.mul(min(float(1), float(0.018).div(length(v).max(0.0001)))), int(6));
      }
    }
    // Blurring what is out of focus takes many passes, so only the sight pays for them.
    this.scoped = null;
    if (this.quality >= 2) this.scoped = this.finish(mix(color, dof(color, scenePass.getViewZNode(), this.focusDistance, float(90), float(1.6)) as unknown as THREE.Node<'vec4'>, this.sight) as THREE.Node<'vec4'>);
    return this.finish(color);
  }

  /** Glow, tones and smooth edges on top of the picture. */
  private finish(color: THREE.Node<'vec4'>): THREE.RenderPipeline {
    const pipe = new THREE.RenderPipeline(this.renderer);
    if (this.quality < 0) {
      // One pass less for each effect. Plain surfaces send back less light than shiny ones.
      pipe.outputNode = this.grade(renderOutput(vec4(color.rgb.mul(1.3), 1)) as unknown as THREE.Node<'vec4'>);
      pipe.outputColorTransform = false;
      return pipe;
    }
    const glow = bloom(color, 0.42, 0.55, 0.85);
    glow.setResolutionScale(this.quality === 0 ? 0.25 : 0.5);
    const mapped = renderOutput(vec4(color.rgb.add(glow.rgb), 1));
    pipe.outputNode = this.grade(convertToTexture(fxaa(mapped)).sample(screenUV.add(this.warp())) as unknown as THREE.Node<'vec4'>);
    pipe.outputColorTransform = false;
    return pipe;
  }

  /** Bends the picture through raindrops on the sight glass and through the hot air over fires. */
  private warp(): THREE.Node<'vec2'> {
    const { sight, heat, aspect } = this;
    return Fn(() => {
      const shift = vec2(0).toVar();
      const wide = vec2(aspect, 1);
      const p = screenUV.sub(0.5).mul(wide).toVar();
      If(sight.greaterThan(0.01).and(env.rain.greaterThan(0)), () => {
        const layer = (count: number, seed: number, rate: number): void => {
          const g = p.mul(count).add(seed).toVar();
          const cell = floor(g).toVar();
          const rnd = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))).mul(43758.5453)).toVar();
          const age = fract(env.time.mul(rnd.z.mul(0.7).add(0.5)).mul(rate).add(rnd.x.mul(7)));
          // A drop lands, holds, then runs down the glass.
          const run = smoothstep(0.55, 1, age).mul(0.55);
          const d = fract(g).sub(0.5).sub(rnd.xy.sub(0.5).mul(0.55)).sub(vec2(0, run)).toVar();
          const size = mix(float(0.07), float(0.24), rnd.z.mul(rnd.z)).mul(smoothstep(0, 0.04, age)).mul(smoothstep(1, 0.8, age));
          const inside = smoothstep(size, size.mul(0.55), length(d.mul(vec2(1, mix(float(1), float(0.6), run))))).mul(step(0.42, rnd.y));
          shift.subAssign(d.mul(inside).mul(3.4 / count).div(wide).mul(sight));
        };
        layer(7, 3.1, 0.16);
        layer(15, 17.7, 0.11);
      });
      for (const h of heat) {
        If(h.w.greaterThan(0.001), () => {
          const d = p.sub(h.xy).div(h.z).toVar();
          // A column that is wider at the bottom and drifts upwards.
          const reach = saturate(float(1).sub(length(d.mul(vec2(1.5, 0.75))))).mul(h.w);
          const t = env.time.mul(5);
          const wave = vec2(sin(d.y.mul(17).add(t)).add(sin(d.y.mul(31).add(d.x.mul(9)).add(t.mul(1.7)))), sin(d.x.mul(23).add(d.y.mul(13)).add(t.mul(1.3))));
          shift.addAssign(wave.mul(reach).mul(h.z).mul(0.011));
        });
      }
      return shift;
    })() as unknown as THREE.Node<'vec2'>;
  }

  /** Cold shadows, warm highlights, grain and a soft dark frame. */
  private grade(input: THREE.Node<'vec4'>): THREE.Node<'vec4'> {
    const { hurt, grain, sight, look } = this;
    // Shade under a real sky is blue enough by itself.
    const shade = tierOf(this.quality).sky ? vec3(0.975, 1, 1.025) : vec3(0.9, 1.0, 1.1);
    return Fn(() => {
      const c = input.rgb.toVar();
      const l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c.assign(max(mix(vec3(l), c, look.x), 0).mul(look.z));
      c.mulAssign(mix(mix(shade, vec3(1.07, 1.0, 0.91), smoothstep(0.05, 0.6, l)), mix(vec3(1.02, 1.0, 0.96), vec3(0.98, 1.0, 1.03), env.dusk), env.day.max(env.dusk)));
      c.assign(mix(c, c.mul(c).mul(float(3).sub(c.mul(2))), look.y));
      const p = screenUV.sub(0.5);
      const edge = dot(p, p);
      c.mulAssign(smoothstep(0.86, 0.12, edge.mul(mix(env.day.mul(-0.5).add(1.05), float(1.5), sight))));
      c.assign(mix(c, vec3(l.mul(0.8).add(0.12), l.mul(0.18), l.mul(0.12)), hurt.mul(smoothstep(0.1, 0.5, edge)).mul(0.75)));
      const seed = dot(screenUV.add(fract(env.time.mul(7.13))), vec2(12.9898, 78.233));
      const noise = fract(sin(seed).mul(43758.5453)).sub(0.5);
      c.addAssign(noise.mul(0.035).mul(grain).mul(float(1).sub(l.mul(0.6))));
      return vec4(saturate(c), 1);
    })();
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.aspect.value = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.resized = true;
  }

  /** A new size wipes the picture, so it only takes effect right before the next one is drawn. */
  private fit(): void {
    this.resized = false;
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(Math.min(ratio, tierOf(this.quality).scale * Math.max(1, ratio)) * (this.quality <= 0 ? tierOf(this.quality).scale : 1) * this.auto);
    this.renderer.setSize(this.width, this.height, false);
  }

  /** Lowers the resolution when frames take too long, and raises it again when there is room. */
  adapt(frameMs: number): void {
    if (frameMs > 400) return;
    this.frameAvg += (frameMs - this.frameAvg) * 0.05;
    if (--this.hold > 0) return;
    const target = this.quality <= 0 ? 30 : 17.5;
    let next = this.auto;
    if (this.frameAvg > target * 1.12) next = Math.max(0.5, this.auto - 0.08);
    else if (this.frameAvg < target * 0.97 && this.auto < 1) next = Math.min(1, this.auto + 0.04);
    if (next === this.auto) return;
    this.auto = next;
    note(`resolution ${Math.round(next * 100)}%`);
    this.hold = 70;
    this.resize(this.width, this.height);
  }

  /** Milliseconds for one frame, on average. */
  get frameMs(): number {
    return this.frameAvg;
  }

  /** Whether the picture is slow although it cannot get any smaller. */
  get struggling(): boolean {
    return this.auto <= 0.5 && this.frameAvg > 36;
  }

  /** Sets the light for the time of day and the weather of a map. */
  setSky(world: World): void {
    const { sky, plan, map } = world;
    const { time, weather } = sky;
    const l = lightOf(sky, !!plan.dry);
    const rain = rainIn(sky);
    const covered = weather === Weather.Snow || weather === Weather.Dust;
    env.day.value = time === Time.Day ? 1 : 0;
    env.dusk.value = time === Time.Dusk ? 1 : 0;
    env.rain.value = rain;
    env.snow.value = weather === Weather.Snow ? 1 : 0;
    env.sand.value = plan.dry ? 1 : 0;
    env.cloud.value = cloudsOf(weather);
    env.thick.value = weather === Weather.Fog ? 0.92 : weather === Weather.Dust ? 0.96 : weather === Weather.Snow ? 0.7 : 0;
    // Evenings follow a rainy day, except in the desert.
    env.wet.value = rain ? 1 : plan.dry ? 0 : covered ? 0.2 : time === Time.Dusk ? 1 : weather === Weather.Fog ? 0.5 : time === Time.Night ? 0.35 : 0;
    env.film.value = !plan.dry && !covered && (time === Time.Dusk || (rain && map === MapId.Rothenburg)) ? 1 : 0;
    env.wind.value.set(3.2, 1.4).multiplyScalar(weather === Weather.Dust ? 2.6 : 1);
    env.sunDir.value.set(...l.dir).normalize();
    env.fogDensity.value = l.haze;
    env.fogColor.value.setRGB(...l.air);
    env.ambient.value.setRGB(...l.ambient);
    this.sun.color.set(l.sun);
    this.sun.intensity = l.power;
    this.hemisphere.color.set(l.above);
    this.hemisphere.groundColor.set(l.below);
    this.fill = l.fill;
    this.hemisphere.intensity = l.fill * (this.mirrorsSky ? SHADE : 1);
    this.reach = Math.min(world.half + 60, 760);
    this.wide?.cover(this.reach, env.sunDir.value);
    this.renderer.toneMappingExposure = l.exposure;
    this.style();
  }

  private turn = false;

  /** Keeps the shadowed area around the player. */
  aimSun(x: number, y: number, z: number, dir: THREE.Vector3): void {
    // Whole steps stop shadow edges from crawling.
    const snap = 140 / Math.max(1, this.sun.shadow.mapSize.x) * 4;
    const sx = Math.round(x / snap) * snap;
    const sz = Math.round(z / snap) * snap;
    this.sun.target.position.set(sx, y, sz);
    this.sun.position.set(sx + dir.x * 150, y + dir.y * 150, sz + dir.z * 150);
    // Every other picture is enough. In between the map keeps the place it was drawn for.
    this.sun.shadow.autoUpdate = false;
    if ((this.turn = !this.turn)) this.sun.shadow.needsUpdate = true;
  }

  /** Prepares the shaders of everything in the scene, for the targets that it is really drawn to. */
  async compile(): Promise<void> {
    if (this.resized) this.fit();
    await this.scenePass?.compileAsync(this.renderer);
  }

  render(): void {
    if (this.resized) this.fit();
    this.mirror?.update(this.camera, this.renderer.domElement.width, this.renderer.domElement.height);
    (this.scoped && this.sight.value > 0.001 ? this.scoped : this.pipeline!).render();
    const { drawCalls, triangles } = this.renderer.info.render;
    if (drawCalls) this.last = [drawCalls, triangles];
  }
}
