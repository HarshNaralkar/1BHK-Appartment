import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {Reflector} from 'three/addons/objects/Reflector.js';

const $ = s => document.querySelector(s);
const canvas = $('#c');
const coarse = matchMedia('(pointer: coarse)').matches;

if (location.protocol === 'file:') {
  const hint = $('#file-hint');
  if (hint) hint.hidden = false;
}

const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
let maxRatio = Math.min(devicePixelRatio || 1, coarse ? 1.75 : 2), ratio = maxRatio;
renderer.setPixelRatio(ratio);

const scene = new THREE.Scene();
const DAY_BG = new THREE.Color('#b9c3d1');
const NIGHT_BG = new THREE.Color('#10141f');
const GOLDEN_BG = new THREE.Color('#d2b494');
scene.background = DAY_BG.clone();

const camera = new THREE.PerspectiveCamera(58, 1, .05, 200);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
scene.environmentIntensity = .75;

let dirty = true;
const invalidate = () => { dirty = true; };

const manager = new THREE.LoadingManager();
manager.onProgress = (_u, n, total) => {
  const pct = Math.round(n / Math.max(1, total) * 100);
  $('#load').style.width = pct + '%';
  if ($('#status').textContent.startsWith('Loading')) {
    $('#status').textContent = `Loading your home… ${pct}%`;
  }
};
const texLoader = new THREE.TextureLoader(manager);

const GROUPS = ['shell', 'floor', 'furn', 'decor', 'plants'];
const uNight = {value: 0};
const uHue = {value: 0};
const uSat = {value: 1};
const uExposure = {value: 1};
const uWarmth = {value: 0};
const TINT = {
  walls: {value: new THREE.Vector3(1, 1, 1)},
  floor: {value: new THREE.Vector3(1, 1, 1)},
  sofa:  {value: new THREE.Vector3(1, 1, 1)},
  wood:  {value: new THREE.Vector3(1, 1, 1)},
  none:  {value: new THREE.Vector3(1, 1, 1)},
};
const nightMaps = {};
const dayMaps = {};

function loadTex(name, loader = texLoader) {
  return new Promise((ok, bad) => loader.load(`./assets/${name}.jpg`, t => {
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    ok(t);
  }, undefined, bad));
}

function bakedMaterial(group, theme) {
  const m = new THREE.MeshBasicMaterial({map: dayMaps[group], toneMapped: false, side: THREE.DoubleSide});
  m.userData.night = {value: dayMaps[group]};
  nightMaps[group] ||= [];
  nightMaps[group].push(m.userData.night);
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, {uNightMap: m.userData.night, uNight, uHue, uSat, uExposure, uWarmth, uTint: TINT[theme]});
    sh.fragmentShader = `uniform sampler2D uNightMap; uniform float uNight,uHue,uSat,uExposure,uWarmth; uniform vec3 uTint;
      vec3 rgb2hsv(vec3 c){vec4 K=vec4(0.,-1./3.,2./3.,-1.);vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));float d=q.x-min(q.w,q.y);return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-10)),d/(q.x+1e-10),q.x);}
      vec3 hsv2rgb(vec3 c){vec3 p=abs(fract(c.xxx+vec3(1.,2./3.,1./3.))*6.-3.);return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y);}
      ` + sh.fragmentShader.replace('#include <map_fragment>', `
      vec3 dayC = texture2D(map, vMapUv).rgb;
      vec3 col = mix(dayC, texture2D(uNightMap, vMapUv).rgb, uNight);
      vec3 hd = rgb2hsv(pow(dayC, vec3(.4545)));
      float blue = smoothstep(.35,.55,hd.y) * smoothstep(.54,.57,hd.x) * (1.-smoothstep(.70,.74,hd.x));
      if (blue > 0. && (uHue != 0. || uSat != 1.)) { vec3 h = rgb2hsv(col); h.x = fract(h.x + uHue); h.y = clamp(h.y*uSat,0.,1.); col = mix(col, hsv2rgb(h), blue); }
      vec3 temp = vec3(1. + uWarmth * .16, 1. + uWarmth * .03, 1. - uWarmth * .18);
      diffuseColor.rgb *= col * uTint * uExposure * temp;`);
  };
  m.customProgramCacheKey = () => 'baked-v2';
  return m;
}

// cutaway: seen from above, whichever outer wall faces the camera is cut at sofa height
const uCut = {value: new THREE.Vector3()};
function withCut(m) {
  if (m.userData.cut) return m;
  const before = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  m.onBeforeCompile = (sh, r) => {
    before.call(m, sh, r);
    sh.uniforms.uCut = uCut;
    sh.vertexShader = 'varying vec3 vW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vW = (modelMatrix * vec4(transformed, 1.)).xyz;');
    sh.fragmentShader = 'uniform vec3 uCut; varying vec3 vW;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if (vW.y > 1.03 && ((uCut.x > .5 && vW.z > .65) || (uCut.y > .5 && vW.x > 2.37) || (uCut.z > .5 && vW.x < -3.66))) discard;');
  };
  m.customProgramCacheKey = () => key + 'cut';
  m.userData.cut = true;
  return m;
}
function cutaway() {
  const up = camera.position.y > 3.4;
  uCut.value.set(+up, +(up && camera.position.x > 2.6), +(up && camera.position.x < -3.9));
}

// Shift framing to center the 3D model in the open area beside the left sidebar
function sidebarOffset() {
  if (document.body.classList.contains('sb-closed') || innerWidth <= 640) return 0;
  return 276 / 2;
}
function frame() {
  const sbClosed = document.body.classList.contains('sb-closed');
  if (mode === 'orbit') {
    if (innerWidth <= 640) {
      // Push house up into the open area above the compact mobile bottom panel
      const sb = $('#sidebar');
      const sbH = (!sbClosed && sb) ? sb.getBoundingClientRect().height : 0;
      const offY = sbH * 0.56;
      camera.zoom = sbClosed ? .94 : .86;
      camera.setViewOffset(innerWidth, innerHeight, 0, offY, innerWidth, innerHeight);
    } else {
      const offX = sidebarOffset();
      camera.zoom = .94;
      camera.setViewOffset(innerWidth, innerHeight, -offX, innerHeight * .02, innerWidth, innerHeight);
    }
  } else {
    // Keep eye-level perspective completely centered & raycast-accurate
    camera.zoom = 1;
    camera.clearViewOffset();
  }
  camera.updateProjectionMatrix();
}

// ---------- model ----------
const units = {};
const dimmable = [];
const skyMeshes = [];
let ceiling, walkRing, mirror;
const LABELS = {
  sofa: 'Sofa',
  bench: 'Sofa console',
  coffee_table: 'Coffee table',
  rug: 'Rug',
  dining: 'Dining set',
  bed: 'Bed',
  side_lamp: 'Lamp table',
  plant_sofa: 'Sofa plant',
  fig_tree: 'Fig tree',
  corner_plant: 'Big plant',
  bed_plant: 'Bedroom plant',
};

async function load() {
  const textures = Promise.all(GROUPS.map(async g => { dayMaps[g] = await loadTex(g + '_day'); }));
  const draco = new DRACOLoader(manager).setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
  const gltfP = new GLTFLoader(manager).setDRACOLoader(draco).loadAsync('./assets/house.glb');
  const [, gltf, tourData] = await Promise.all([textures, gltfP, fetch('./assets/tour.json').then(r => r.json())]);

  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse(o => { if (o.isMesh) meshes.push(o); });
  const cache = {};

  for (const o of meshes) {
    let n = o;
    while (n && !n.name.includes('__')) n = n.parent;
    const [unit, group, themeRaw] = (n ? n.name : 'static__decor__none').split('__');
    const theme = (themeRaw || 'none').replace(/[_.]?\d+$/, '');
    if (GROUPS.includes(group)) {
      o.material = cache[group + theme] ||= bakedMaterial(group, TINT[theme] ? theme : 'none');
    } else if (group === 'glass') {
      o.material = new THREE.MeshPhysicalMaterial({
        color: '#dff0f2', transparent: true, opacity: .14, roughness: .04, metalness: 0,
        side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.6,
      });
      o.renderOrder = 2;
    } else if (group === 'art' || group === 'sky') {
      const src = o.material;
      const map = src.map || src.emissiveMap;
      o.material = new THREE.MeshBasicMaterial({map, toneMapped: false, side: THREE.DoubleSide});
      dimmable.push({
        m: o.material,
        night: group === 'sky' ? new THREE.Color('#26304d') : new THREE.Color('#8a6f55'),
        day: new THREE.Color(group === 'sky' ? '#ffffff' : '#d9d9d9'),
      });
    }
    o.userData = {unit: unit || 'static', group};
    if (group === 'sky') skyMeshes.push(o);
    else withCut(o.material);
  }
  dimmable.forEach(d => d.m.color.copy(d.day));
  scene.add(root);

  const shadowTex = makeShadow();
  for (const id of Object.keys(LABELS)) {
    const mine = meshes.filter(o => o.userData.unit === id && !['shell', 'floor', 'art', 'sky'].includes(o.userData.group));
    if (!mine.length) continue;
    const box = new THREE.Box3();
    mine.forEach(o => box.expandByObject(o));
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    const g = new THREE.Group();
    g.position.set(c.x, 0, c.z);
    g.name = id;
    scene.add(g);
    mine.forEach(o => g.attach(o));
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(s.x * 1.25, s.z * 1.25),
      new THREE.MeshBasicMaterial({
        map: shadowTex, transparent: true, depthWrite: false,
        opacity: id === 'rug' ? .18 : .42, toneMapped: false,
      })
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = .019 + (id === 'rug' ? -.017 : 0);
    sh.userData.isShadow = true;
    g.add(sh);
    units[id] = {g, home: {x: c.x, z: c.z, r: 0}, size: s};
  }

  ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 9.8),
    new THREE.MeshBasicMaterial({color: '#d9d6d0', side: THREE.DoubleSide, toneMapped: false})
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(-.65, 3.46, -4.12);
  scene.add(ceiling);

  // Subtle floor ring shown when clicking a floor spot to walk there
  walkRing = new THREE.Mesh(
    new THREE.RingGeometry(.16, .24, 32),
    new THREE.MeshBasicMaterial({color: '#f4f1ea', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, toneMapped: false})
  );
  walkRing.rotation.x = -Math.PI / 2;
  walkRing.position.y = .035;
  scene.add(walkRing);

  // Live planar reflection for the round bathroom vanity mirror
  const mirrorRes = coarse ? 384 : 512;
  mirror = new Reflector(new THREE.CircleGeometry(.415, 48), {
    clipBias: .003,
    textureWidth: mirrorRes,
    textureHeight: mirrorRes,
    color: 0xdce4e8,
  });
  mirror.position.set(-1.42, 1.55, -5.026);
  scene.add(mirror);

  return tourData;
}

function makeShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  x.filter = 'blur(12px)';
  x.fillStyle = '#000';
  x.fillRect(26, 26, 76, 76);
  return new THREE.CanvasTexture(c);
}

// ---------- camera & interactive walkthrough ----------
const EYE_Y = 1.62;
const PLAYER_R = 0.21;
const WALK_BOUNDS = {minX: -3.45, maxX: 2.15, minZ: -8.35, maxZ: .55};

// Static 2D wall & fixed-fixture colliders [minX, maxX, minZ, maxZ] in Three.js coords
// Doorway gaps (jali, bathroom, bedroom) are kept wide enough for smooth passage.
const WALL_COLLIDERS = [
  // Bathroom south wall (doorway gap x: -1.78..-0.92)
  [-3.70, -1.78, -1.96, -1.72],
  [-0.92, -0.72, -1.96, -1.72],
  // Bathroom east wall (along hallway, z: -5.22..-1.72)
  [-0.96, -0.72, -5.22, -1.72],
  // Bathroom north wall (shared with bedroom)
  [-3.70, -0.72, -5.26, -4.98],
  // Hallway built-in cabinet / bench (south of bathroom wall)
  [-3.68, -2.05, -1.72, -1.24],
  // Entryway shoe console (left of entrance)
  [-3.68, -3.12, -1.05, -0.15],
  // Jali divider screen (leaves wide walkway gap z: -1.72..-0.75)
  [-0.96, -0.76, -0.72,  0.75],
  // Bedroom east wall (doorway gap z: -6.58..-5.65)
  [-0.68, -0.46, -8.55, -6.58],
  [-0.68, -0.46, -5.65, -4.98],
  // Bedroom wardrobe (against bathroom north wall)
  [-3.68, -2.18, -5.68, -5.18],
  // Bathroom shower glass enclosure (back-left)
  [-3.70, -2.32, -5.06, -3.60],
  // Bathroom vanity cabinet (back-right)
  [-2.04, -0.82, -5.06, -4.54],
  // Bathroom toilet (left wall)
  [-3.68, -2.92, -3.32, -2.56],
  // Kitchen counter & stove peninsula (right side)
  [ 1.48,  2.42, -7.85, -5.55],
  [ 0.65,  2.42, -6.02, -5.52],
  // Living room TV console (entrance wall)
  [ 0.20,  1.72,  0.22,  0.75],
];

// Movable units that block walking (rug & tiny plants stay walkable)
const SOLID_UNITS = new Set(['sofa', 'bench', 'coffee_table', 'dining', 'bed', 'side_lamp']);
const _tmpBox = new THREE.Box3();
let furnitureVisible = true;

function pushOutCircleAABB(pos, minX, maxX, minZ, maxZ, r) {
  const cx = THREE.MathUtils.clamp(pos.x, minX, maxX);
  const cz = THREE.MathUtils.clamp(pos.z, minZ, maxZ);
  let dx = pos.x - cx;
  let dz = pos.z - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) return;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    const push = r - d;
    pos.x += (dx / d) * push;
    pos.z += (dz / d) * push;
  } else {
    // Inside box: push out along nearest edge
    const l = Math.abs(pos.x - minX), rt = Math.abs(maxX - pos.x);
    const t = Math.abs(pos.z - minZ), b = Math.abs(maxZ - pos.z);
    const m = Math.min(l, rt, t, b);
    if (m === l) pos.x = minX - r;
    else if (m === rt) pos.x = maxX + r;
    else if (m === t) pos.z = minZ - r;
    else pos.z = maxZ + r;
  }
}

function resolveCollisions(pos) {
  for (let pass = 0; pass < 3; pass++) {
    pos.x = THREE.MathUtils.clamp(pos.x, WALK_BOUNDS.minX, WALK_BOUNDS.maxX);
    pos.z = THREE.MathUtils.clamp(pos.z, WALK_BOUNDS.minZ, WALK_BOUNDS.maxZ);
    for (let i = 0; i < WALL_COLLIDERS.length; i++) {
      const c = WALL_COLLIDERS[i];
      pushOutCircleAABB(pos, c[0], c[1], c[2], c[3], PLAYER_R);
    }
    if (furnitureVisible) {
      for (const id of SOLID_UNITS) {
        const u = units[id];
        if (!u) continue;
        _tmpBox.setFromObject(u.g);
        // Slight inward padding for natural closeness to sofa/table edges
        pushOutCircleAABB(pos, _tmpBox.min.x + .06, _tmpBox.max.x - .06, _tmpBox.min.z + .06, _tmpBox.max.z - .06, PLAYER_R);
      }
    }
  }
}

// Verified eye-level stops through the apartment (doorway-safe, unobstructed)
const WALK_STOPS = [
  {id: 'Entrance',  label: 'Entrance',   p: [-2.12, EYE_Y,  0.10], a: [-1.95, 1.15, -1.55], zone: 'foyer'},
  {id: 'Foyer',     label: 'Foyer',      p: [-1.05, EYE_Y, -0.40], a: [-2.75, 0.98, -1.35], zone: 'foyer'},
  {id: 'Bathroom',  label: 'Bathroom',   p: [-1.05, 1.68, -2.05], a: [-2.45, 1.05, -3.75], fov: 82, zone: 'bath'},
  {id: 'Living',    label: 'Living',     p: [-0.25, EYE_Y,  0.15], a: [ 1.15, 0.72, -2.05], zone: 'main'},
  {id: 'TVLounge',  label: 'TV lounge',  p: [ 0.05, EYE_Y, -2.65], a: [ 1.05, 1.02,  0.65], zone: 'main'},
  {id: 'Dining',    label: 'Dining',     p: [-0.20, EYE_Y, -3.25], a: [ 1.28, 0.76, -4.80], zone: 'main'},
  {id: 'Kitchen',   label: 'Kitchen',    p: [ 0.25, EYE_Y, -5.35], a: [ 1.78, 0.92, -6.95], zone: 'main'},
  {id: 'Bedroom',   label: 'Bedroom',    p: [-0.80, EYE_Y, -6.30], a: [-2.85, 0.72, -7.65], zone: 'bed'},
  {id: 'CityView',  label: 'City view',  p: [-2.95, EYE_Y, -6.35], a: [-0.85, 0.98, -8.50], zone: 'bed'},
];

function zoneOf(x, z) {
  if (x < -0.95 && z < -1.85 && z > -5.25) return 'bath';
  if (x < -0.55 && z <= -5.25) return 'bed';
  if (x < -0.95 && z >= -1.85) return 'foyer';
  return 'main';
}

// Doorway-safe waypoint routing so walking never cuts through interior walls
function buildWalkWaypoints(fx, fz, tx, tz, finalLook) {
  const fromZ = zoneOf(fx, fz), toZ = zoneOf(tx, tz);
  const pts = [];
  if (fromZ !== toZ) {
    // Exit current enclosed room through its doorway
    if (fromZ === 'bath')  pts.push([-1.33, -2.25], [-1.33, -1.65], [-0.45, -1.65]);
    if (fromZ === 'foyer') pts.push([-1.33, -1.45], [-0.45, -1.45]);
    if (fromZ === 'bed')   pts.push([-0.65, -6.20], [ 0.10, -6.10]);
    // Enter target enclosed room through its doorway
    if (toZ === 'bath')  pts.push([-0.45, -1.65], [-1.33, -1.65], [-1.33, -2.30]);
    if (toZ === 'foyer') pts.push([-0.45, -1.45], [-1.33, -1.45]);
    if (toZ === 'bed')   pts.push([ 0.10, -6.10], [-0.65, -6.20]);
  }
  pts.push([tx, tz]);

  const segs = [];
  let cx = fx, cy = camera.position.y, cz = fz, cyaw = look.yaw, cpitch = look.pitch;
  for (let i = 0; i < pts.length; i++) {
    const [nx, nz] = pts[i];
    const dist = Math.hypot(nx - cx, nz - cz);
    if (dist < .08 && i < pts.length - 1) continue;
    const isLast = i === pts.length - 1;
    let tyaw = dist > .08 ? Math.atan2(-(nx - cx), -(nz - cz)) : cyaw;
    let tpitch = isLast ? -.05 : THREE.MathUtils.clamp(cpitch, -.18, .08);
    if (isLast && finalLook) {
      const yp = yawPitchFrom([nx, EYE_Y, nz], finalLook);
      tyaw = yp.yaw;
      tpitch = yp.pitch;
    }
    const segYawTo = shortestAngle(cyaw, tyaw);
    segs.push({
      from: new THREE.Vector3(cx, cy, cz),
      to: new THREE.Vector3(nx, EYE_Y, nz),
      yawFrom: cyaw,
      yawTo: segYawTo,
      pitchFrom: cpitch,
      pitchTo: tpitch,
      t: 0,
      dur: THREE.MathUtils.clamp(dist / Math.max(.9, walkSpeed), isLast ? .75 : .42, 3.2),
    });
    cx = nx; cy = EYE_Y; cz = nz; cyaw = segYawTo; cpitch = tpitch;
  }
  return segs;
}

// Full smooth auto-walk route across the home
const AUTO_WALK_ORDER = ['Entrance', 'Foyer', 'Bathroom', 'Living', 'TVLounge', 'Dining', 'Kitchen', 'Bedroom', 'CityView'];

let tour, mode = 'walk';
const look = {yaw: 0, pitch: 0, vy: 0, vp: 0};
const orbit = {target: new THREE.Vector3(-.5, .5, -3.9), r: 15, rGoal: 15, az: 0, el: 1.0, vaz: 0, vel: 0};
let baseFov = 68, zoom = 1, zoomGoal = 1, viewTimer = null;

// Walkthrough motion state
let walkSpeed = 1.65;
let walkMove = null;
let walkQueue = [];
let autoWalk = false, autoIdx = 0, autoPause = 0;
let stepPhase = 0, ringFade = 0;
const keys = new Set();
const dpad = {f: 0, s: 0}; // forward, strafe
const walkVel = new THREE.Vector2(0, 0);

const _fwd = new THREE.Vector3(), _right = new THREE.Vector3();
const V = (a, out = new THREE.Vector3()) => out.set(a[0], a[1], a[2]);

function shortestAngle(from, to) {
  const diff = ((to - from + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return from + diff;
}

function yawPitchFrom(p, a) {
  const d = new THREE.Vector3(a[0] - p[0], a[1] - p[1], a[2] - p[2]).normalize();
  return {
    yaw: Math.atan2(-d.x, -d.z),
    pitch: Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)),
  };
}

function fitFov(f) {
  const a = innerWidth / innerHeight;
  const t = Math.tan(THREE.MathUtils.degToRad(f) / 2);
  const k = a > .5625 ? Math.max(.64, Math.pow(.5625 / a, .42)) : 1;
  return THREE.MathUtils.radToDeg(2 * Math.atan(t * k * zoom));
}
function setFov(f) {
  baseFov = f;
  camera.fov = fitFov(f);
  camera.updateProjectionMatrix();
}

let captionTimer = null;
function caption(s) {
  const el = $('#caption');
  if (el.dataset.text === s) return;
  el.dataset.text = s;
  clearTimeout(captionTimer);
  el.classList.add('swap');
  captionTimer = setTimeout(() => {
    el.textContent = s;
    el.classList.remove('swap');
  }, 130);
}

function setLookFrom(p, a) {
  const yp = yawPitchFrom(p, a);
  look.yaw = yp.yaw;
  look.pitch = yp.pitch;
  look.vy = look.vp = 0;
}
function applyLook() { camera.rotation.set(look.pitch, look.yaw, 0, 'YXZ'); }

function applyOrbit() {
  const fit = Math.max(1, .62 / (innerWidth / innerHeight));
  const r = orbit.r * fit;
  camera.position.set(
    orbit.target.x + r * Math.cos(orbit.el) * Math.sin(orbit.az),
    orbit.target.y + r * Math.sin(orbit.el),
    orbit.target.z + r * Math.cos(orbit.el) * Math.cos(orbit.az)
  );
  camera.lookAt(orbit.target);
}

function updateModeLabel() {
  const lbl = $('#mode-label');
  if (lbl) lbl.textContent = autoWalk ? 'Auto Walkthrough' : (mode === 'orbit' ? 'Overview' : 'Walkthrough');
  const wh = $('#walk-hint');
  if (wh) wh.hidden = mode !== 'walk';
  const joy = $('#joystick');
  if (joy) joy.hidden = mode !== 'walk' || !(coarse || innerWidth <= 768);
}

function setSidebarOpen(open) {
  document.body.classList.toggle('sb-closed', !open);
  frame();
  invalidate();
}

function enterWalkImmediate(stop = WALK_STOPS[0]) {
  mode = 'walk';
  autoWalk = false;
  walkMove = null;
  walkQueue = [];
  zoom = zoomGoal = wideMode ? 1.48 : 1;
  setFov(72);
  camera.position.set(stop.p[0], stop.p[1], stop.p[2]);
  setLookFrom(stop.p, stop.a);
  applyLook();
  caption(stop.label);
  updateModeLabel();
  invalidate();
}

function walkToStop(stop, fromAuto = false) {
  if (!fromAuto) autoWalk = false;
  if (mode === 'orbit') {
    // Transition cleanly from overview down into eye-level room
    clearTimeout(viewTimer);
    $('#fade').classList.add('on');
    viewTimer = setTimeout(() => {
      mode = 'walk';
      zoom = zoomGoal = wideMode ? 1.48 : 1;
      setFov(stop.fov || 72);
      camera.position.set(stop.p[0], stop.p[1], stop.p[2]);
      setLookFrom(stop.p, stop.a);
      applyLook();
      caption(stop.label);
      updateModeLabel();
      if (tab === 'walk') panel();
      invalidate();
      $('#fade').classList.remove('on');
    }, 180);
    return;
  }

  mode = 'walk';
  setFov(stop.fov || 72);
  walkQueue = buildWalkWaypoints(camera.position.x, camera.position.z, stop.p[0], stop.p[2], stop.a);
  walkMove = walkQueue.shift() || null;
  look.vy = look.vp = 0;
  caption(stop.label);
  updateModeLabel();
  if (tab === 'walk' && !fromAuto) panel();
  invalidate();
}

function walkToPoint(x, z) {
  autoWalk = false;
  const target = new THREE.Vector3(
    THREE.MathUtils.clamp(x, WALK_BOUNDS.minX, WALK_BOUNDS.maxX),
    EYE_Y,
    THREE.MathUtils.clamp(z, WALK_BOUNDS.minZ, WALK_BOUNDS.maxZ)
  );
  resolveCollisions(target);
  const tx = target.x, tz = target.z;
  const dist = Math.hypot(tx - camera.position.x, tz - camera.position.z);
  if (dist < .12) return;
  walkQueue = buildWalkWaypoints(camera.position.x, camera.position.z, tx, tz, null);
  walkMove = walkQueue.shift() || null;
  if (walkRing) {
    walkRing.position.set(tx, .035, tz);
    ringFade = 1;
  }
  updateModeLabel();
  invalidate();
}

function toggleAutoWalk() {
  if (autoWalk) {
    autoWalk = false;
    walkMove = null;
    walkQueue = [];
    updateModeLabel();
    if (tab === 'walk') panel();
    return;
  }
  autoWalk = true;
  autoIdx = 0;
  autoPause = 0;
  const stop = WALK_STOPS.find(s => s.id === AUTO_WALK_ORDER[0]) || WALK_STOPS[0];
  walkToStop(stop, true);
  if (innerWidth <= 640) setSidebarOpen(false);
  if (tab === 'walk') panel();
}

function orbitMode(el = 1.05, az = 0) {
  mode = 'orbit';
  autoWalk = false;
  walkMove = null;
  walkQueue = [];
  orbit.el = el;
  orbit.az = az;
  orbit.vaz = orbit.vel = 0;
  orbit.r = orbit.rGoal = 15;
  orbit.target.set(-.5, .5, -3.9);
  zoom = zoomGoal = 1;
  setFov(46);
  applyOrbit();
  caption('Overview');
  updateModeLabel();
  invalidate();
}

function showView(v) {
  autoWalk = false;
  walkMove = null;
  walkQueue = [];
  clearTimeout(viewTimer);
  $('#fade').classList.add('on');
  viewTimer = setTimeout(() => {
    zoom = zoomGoal = wideMode ? 1.48 : 1;
    caption(v.label);
    setFov(v.fov);
    if (['Hero', 'Iso', 'TopDown'].includes(v.id)) {
      mode = 'orbit';
      const d = V(v.p).sub(V(v.a));
      orbit.target.copy(V(v.a));
      orbit.r = orbit.rGoal = d.length() / Math.max(1, .62 / (innerWidth / innerHeight));
      orbit.el = Math.min(1.55, Math.asin(d.y / d.length()));
      orbit.az = Math.atan2(d.x, d.z);
      orbit.vaz = orbit.vel = 0;
      applyOrbit();
    } else {
      mode = 'walk';
      setLookFrom(v.p, v.a);
      applyLook();
      camera.position.set(v.p[0], v.p[1], v.p[2]);
    }
    updateModeLabel();
    if (innerWidth <= 640) setSidebarOpen(false);
    invalidate();
    $('#fade').classList.remove('on');
  }, 190);
}

// ---------- day / night & lighting presets ----------
const LIGHT_PRESETS = {
  'Daylight':     {night: 0,    exp: 1.00, warm: 0.00},
  'Crisp bright': {night: 0,    exp: 1.14, warm: -0.22},
  'Golden hour':  {night: 0.24, exp: 1.02, warm: 0.58},
  'Soft evening': {night: 0.62, exp: 0.96, warm: 0.42},
  'Night lamp':   {night: 1.0,  exp: 1.04, warm: 0.16},
  'Warm studio':  {night: 0.18, exp: 1.08, warm: 0.28},
};
const light = {preset: 'Daylight', night: 0, exp: 1, warm: 0};
let nightTarget = 0, nightReady = null, nightLoading = false;

function ensureNightMaps() {
  if (nightReady) return nightReady;
  nightLoading = true;
  nightReady = Promise.all(GROUPS.map(async g => {
    const t = await loadTex(g + '_night', new THREE.TextureLoader());
    renderer.initTexture(t);
    nightMaps[g]?.forEach(u => { u.value = t; });
  })).finally(() => { nightLoading = false; }).catch(e => { nightReady = null; throw e; });
  return nightReady;
}

function updateNightButton() {
  $('#night').textContent = nightLoading ? 'Loading…' : (nightTarget >= .5 ? '☀ Day' : '☾ Night');
}

function syncDimmables() {
  const n = uNight.value;
  const exp = THREE.MathUtils.clamp(uExposure.value, .65, 1.25);
  dimmable.forEach(d => d.m.color.copy(d.day).lerp(d.night, n).multiplyScalar(exp));
}

async function applyLight(save = true) {
  if (light.night > 0 && !nightReady) {
    updateNightButton();
    try { await ensureNightMaps(); } catch { updateNightButton(); return; }
  }
  nightTarget = light.night;
  uExposure.value = light.exp;
  uWarmth.value = light.warm;
  syncDimmables();
  updateNightButton();
  if (save) localStorageSet('light', light);
  invalidate();
}

async function setNight(on) {
  light.preset = on ? 'Night lamp' : 'Daylight';
  light.night = on ? 1 : 0;
  light.exp = on ? 1.04 : 1.0;
  light.warm = on ? 0.16 : 0;
  await applyLight();
  if (tab === 'light') panel();
}

// ---------- colours ----------
const COLORS = {
  walls:  [['#f1efea',[1,1,1]], ['#cdd8c6',[.82,.9,.79]], ['#ecd3c0',[1,.86,.75]], ['#c3ccda',[.76,.83,.95]], ['#6f7b8c',[.34,.41,.52]]],
  floor:  [['#c2a27e',[1,1,1]], ['#8f6a49',[.66,.55,.46]], ['#e2d3bd',[1.18,1.2,1.2]], ['#a9a49b',[.82,.88,.98]]],
  sofa:   [['#d6cfc3',[1,1,1]], ['#8fa285',[.62,.75,.58]], ['#c07a5a',[.95,.6,.45]], ['#5b6b8a',[.38,.47,.68]], ['#4a4a4d',[.34,.34,.37]]],
  wood:   [['#8d6241',[1,1,1]], ['#4a3326',[.52,.47,.45]], ['#c79a66',[1.4,1.4,1.3]]],
  accent: [['#2c4f9e',[0,1]], ['#2f8f6a',[-.19,.85]], ['#b5563a',[.43,.95]], ['#b98a2e',[-.5,.95]], ['#a14a74',[.31,.8]], ['#55585e',[0,.12]]],
};
const THEMES = {
  'Porcelain blue': [0,0,0,0,0],
  'Sage garden':    [1,0,1,0,1],
  'Terracotta':     [2,1,2,0,2],
  'Midnight':       [4,1,3,1,3],
  'Blush':          [2,2,0,2,4],
  'Scandi':         [0,2,4,2,5],
};
const style = {walls: 0, floor: 0, sofa: 0, wood: 0, accent: 0};
function applyStyle() {
  for (const k of ['walls', 'floor', 'sofa', 'wood']) TINT[k].value.fromArray(COLORS[k][style[k]][1]);
  [uHue.value, uSat.value] = COLORS.accent[style.accent][1];
  localStorageSet('style', style);
  invalidate();
}
function localStorageSet(k, v) { try { localStorage.setItem('loft-' + k, JSON.stringify(v)); } catch {} }
function localStorageGet(k) { try { return JSON.parse(localStorage.getItem('loft-' + k)); } catch { return null; } }

// ---------- arrange ----------
let selected = null;
const helper = new THREE.Box3Helper(new THREE.Box3(), 0xffc46b);
helper.visible = false;
scene.add(helper);

const LAYOUTS = {
  'TV lounge': {},
  'Open floor': {sofa:[1.9,-1.6,-1], coffee_table:[.8,-1.6,-1], rug:[.95,-1.6,-1], bench:[.9,-3.0,0], side_lamp:[2.15,-2.9,0], plant_sofa:[-.25,.2,0]},
  'Cinema distance': {sofa:[null,-2.35,0], coffee_table:[null,-1.2,0], rug:[null,-1.5,0], bench:[null,-3.12,0], side_lamp:[null,-2.35,0], plant_sofa:[null,-3.2,0]},
  'Table turned': {dining:[1.5,-4.55,1]},
  'Bed by window': {bed:[null,-7.7,0]},
};

function setFurnitureVisible(show) {
  furnitureVisible = show;
  if (!show) select(null);
  for (const u of Object.values(units)) u.g.visible = show;
  panel();
  invalidate();
}

function applyLayout(name, animate = true) {
  if (!furnitureVisible) setFurnitureVisible(true);
  const L = LAYOUTS[name] || LAYOUTS['TV lounge'];
  select(null);
  const moves = Object.entries(units).map(([id, u]) => {
    const t = L[id];
    const targetA = (t ? t[2] : 0) * Math.PI / 2;
    return {
      u,
      from: {x: u.g.position.x, z: u.g.position.z, a: u.g.rotation.y},
      to: {x: t && t[0] !== null ? t[0] : u.home.x, z: t ? t[1] : u.home.z, a: shortestAngle(u.g.rotation.y, targetA)},
    };
  });
  anim = {moves, t: animate ? 0 : 1};
  invalidate();
}
let anim = null;
function select(id) {
  selected = id;
  helper.visible = !!id;
  if (id && units[id]) refreshHelper();
  document.querySelectorAll('[data-unit]').forEach(b => b.classList.toggle('on', b.dataset.unit === id));
  invalidate();
}
function refreshHelper() {
  if (selected && units[selected]) helper.box.setFromObject(units[selected].g);
}
function saveLayout() {
  localStorageSet('layout2', Object.fromEntries(Object.entries(units).map(([id, u]) => [id, [u.g.position.x, u.g.position.z, u.g.rotation.y]])));
}
function restoreLayout() {
  const s = localStorageGet('layout2');
  if (!s) return;
  for (const [id, [x, z, a]] of Object.entries(s)) {
    if (units[id]) {
      units[id].g.position.x = x;
      units[id].g.position.z = z;
      units[id].g.rotation.y = a;
    }
  }
}

// ---------- sidebar UI ----------
let tab = 'walk';
function el(tag, props, parent) { const e = Object.assign(document.createElement(tag), props); parent?.appendChild(e); return e; }
function section(parent, label) {
  const sec = el('div', {className: 'section'}, parent);
  if (label) el('div', {className: 'sec-label', textContent: label}, sec);
  return sec;
}
function bindDpadBtn(btn, f, s) {
  const start = e => { e.preventDefault(); autoWalk = false; walkMove = null; walkQueue = []; dpad.f = f; dpad.s = s; updateModeLabel(); invalidate(); };
  const stop = () => { if (dpad.f === f && dpad.s === s) { dpad.f = 0; dpad.s = 0; } };
  btn.addEventListener('pointerdown', start);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(ev, stop);
}

function panel() {
  const p = $('#panel');
  const prevScroll = p.scrollTop;
  p.innerHTML = '';

  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));

  if (tab === 'walk') {
    const sAuto = section(p, 'Walkthrough');
    el('button', {
      textContent: autoWalk ? '❚❚ Stop auto walk' : '▶ Auto walk through home',
      className: autoWalk ? 'on' : 'btn-primary',
      onclick: toggleAutoWalk,
    }, sAuto);

    const spRow = el('div', {className: 'slider-row'}, sAuto);
    const spLbl = el('label', {}, spRow);
    el('span', {textContent: 'Walk speed'}, spLbl);
    const spVal = el('span', {textContent: walkSpeed.toFixed(1) + ' m/s'}, spLbl);
    el('input', {
      type: 'range', min: 8, max: 32, value: Math.round(walkSpeed * 10),
      oninput: e => { walkSpeed = e.target.value / 10; spVal.textContent = walkSpeed.toFixed(1) + ' m/s'; },
    }, spRow);

    const sRooms = section(p, 'Walk to room');
    const g = el('div', {className: 'grid2'}, sRooms);
    for (const st of WALK_STOPS) {
      el('button', {textContent: st.label, onclick: () => { walkToStop(st); if (innerWidth <= 640) setSidebarOpen(false); }}, g);
    }

    const sPad = section(p, 'Manual step');
    const pad = el('div', {className: 'dpad'}, sPad);
    el('div', {className: 'empty'}, pad);
    bindDpadBtn(el('button', {textContent: '↑', ariaLabel: 'Walk forward'}, pad), 1, 0);
    el('div', {className: 'empty'}, pad);
    bindDpadBtn(el('button', {textContent: '←', ariaLabel: 'Step left'}, pad), 0, -1);
    bindDpadBtn(el('button', {textContent: '↓', ariaLabel: 'Walk backward'}, pad), -1, 0);
    bindDpadBtn(el('button', {textContent: '→', ariaLabel: 'Step right'}, pad), 0, 1);
  }

  if (tab === 'views') {
    const s = section(p, 'Camera angles');
    const g = el('div', {className: 'grid2'}, s);
    for (const v of tour.views) el('button', {textContent: v.label, onclick: () => showView(v)}, g);
    const sF = section(p, 'Furniture');
    el('button', {
      textContent: furnitureVisible ? 'Remove furniture (empty view)' : 'Show furniture',
      className: furnitureVisible ? '' : 'on',
      onclick: () => setFurnitureVisible(!furnitureVisible),
    }, sF);
  }

  if (tab === 'light') {
    const sP = section(p, 'Lighting presets');
    const g = el('div', {className: 'grid2'}, sP);
    for (const [name, cfg] of Object.entries(LIGHT_PRESETS)) {
      el('button', {
        textContent: name,
        className: light.preset === name ? 'on' : '',
        onclick: () => { light.preset = name; light.night = cfg.night; light.exp = cfg.exp; light.warm = cfg.warm; applyLight(); panel(); },
      }, g);
    }

    const sA = section(p, 'Adjustments');
    const addSlider = (label, min, max, val, fmt, onChange) => {
      const row = el('div', {className: 'slider-row'}, sA);
      const lbl = el('label', {}, row);
      el('span', {textContent: label}, lbl);
      const out = el('span', {textContent: fmt(val)}, lbl);
      el('input', {type: 'range', min, max, value: val, oninput: e => { const v = +e.target.value; out.textContent = fmt(v); onChange(v); }}, row);
    };
    addSlider('Night mix', 0, 100, Math.round(light.night * 100), v => v + '%', v => { light.preset = ''; light.night = v / 100; applyLight(); });
    addSlider('Brightness', 65, 135, Math.round(light.exp * 100), v => (v / 100).toFixed(2) + '×', v => { light.preset = ''; light.exp = v / 100; applyLight(); });
    addSlider('Warmth', -100, 100, Math.round(light.warm * 100), v => (v > 0 ? '+' : '') + v, v => { light.preset = ''; light.warm = v / 100; applyLight(); });
  }

  if (tab === 'style') {
    const sT = section(p, 'Themes');
    const g = el('div', {className: 'grid2'}, sT);
    for (const [name, v] of Object.entries(THEMES)) {
      el('button', {textContent: name, onclick: () => { ['walls', 'floor', 'sofa', 'wood', 'accent'].forEach((k, i) => style[k] = v[i]); applyStyle(); panel(); }}, g);
    }
    for (const [k, label] of [['walls', 'Walls'], ['floor', 'Floor'], ['sofa', 'Sofa'], ['wood', 'Wood'], ['accent', 'Accent']]) {
      const s = section(p, label);
      const sw = el('div', {className: 'swatches'}, s);
      COLORS[k].forEach(([hex], i) => el('button', {
        className: 'sw' + (style[k] === i ? ' on' : ''),
        style: `background:${hex}`,
        ariaLabel: label + ' colour ' + (i + 1),
        onclick: () => { style[k] = i; applyStyle(); panel(); },
      }, sw));
    }
  }

  if (tab === 'arrange') {
    const sL = section(p, 'Preset layouts');
    const gl = el('div', {className: 'grid2'}, sL);
    for (const n of Object.keys(LAYOUTS)) el('button', {textContent: n, onclick: () => applyLayout(n)}, gl);

    const sM = section(p, 'Select to drag');
    const gm = el('div', {className: 'grid2'}, sM);
    for (const id of Object.keys(units)) {
      const x = el('button', {textContent: LABELS[id], onclick: () => select(id)}, gm);
      x.dataset.unit = id;
      x.classList.toggle('on', id === selected);
    }

    const sC = section(p, 'Actions');
    const gc = el('div', {className: 'grid2'}, sC);
    el('button', {textContent: '↺ -45°', onclick: () => { if (!selected) return; units[selected].g.rotation.y -= Math.PI / 4; refreshHelper(); saveLayout(); invalidate(); }}, gc);
    el('button', {textContent: '↻ +45°', onclick: () => { if (!selected) return; units[selected].g.rotation.y += Math.PI / 4; refreshHelper(); saveLayout(); invalidate(); }}, gc);
    el('button', {textContent: 'Top view', onclick: () => orbitMode(1.5, 0)}, gc);
    el('button', {textContent: 'Reset', onclick: () => { applyLayout('TV lounge'); try { localStorage.removeItem('loft-layout2'); } catch {} }}, gc);
    el('button', {
      textContent: furnitureVisible ? 'Empty view' : 'Show furniture',
      className: furnitureVisible ? '' : 'on',
      onclick: () => setFurnitureVisible(!furnitureVisible),
    }, sC);
  }
  p.scrollTop = prevScroll;
}

document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  const next = b.dataset.tab;
  const was = tab;
  tab = next;
  if (next === 'arrange' && was !== 'arrange') orbitMode(1.25, 0);
  if (next !== 'arrange') select(null);
  if (next === 'walk' && was !== 'walk' && mode === 'orbit') walkToStop(WALK_STOPS[0]);
  panel();
  invalidate();
});

$('#sb-close').onclick = () => setSidebarOpen(false);
$('#menu-toggle').onclick = () => setSidebarOpen(true);
$('#night').onclick = () => setNight(nightTarget < .5);
let wideMode = false;
function syncWideBtn() {
  const b = $('#wide');
  if (b) { b.classList.toggle('on', wideMode); b.textContent = wideMode ? '1×' : '0.5×'; }
}
$('#wide').onclick = () => {
  wideMode = !wideMode;
  if (mode === 'orbit') {
    orbit.rGoal = THREE.MathUtils.clamp(wideMode ? orbit.rGoal * 1.38 : orbit.rGoal / 1.38, 4, 30);
  } else {
    zoomGoal = wideMode ? 1.48 : 1.0;
  }
  syncWideBtn();
  invalidate();
};
$('#full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
if (!document.documentElement.requestFullscreen) $('#full').style.display = 'none';
$('#shot').onclick = () => {
  cutaway();
  frame();
  renderer.render(scene, camera);
  canvas.toBlob(b => {
    const a = el('a', {href: URL.createObjectURL(b), download: 'apartment-loft.jpg'});
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/jpeg', .94);
};

addEventListener('keydown', e => {
  if (!tour || ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
  const k = e.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
    keys.add(k);
    if (mode === 'walk') { autoWalk = false; walkMove = null; walkQueue = []; updateModeLabel(); invalidate(); }
  } else if (k === 'n') $('#night').click();
  else if (k === 'r') orbitMode();
  else if (k === 'f') $('#full').click();
  else if (e.code === 'Space' && mode === 'walk') { e.preventDefault(); toggleAutoWalk(); }
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => { keys.clear(); dpad.f = dpad.s = 0; });

// ---------- pointer: drag to look/orbit, click floor to walk, drag furniture ----------
const pointers = new Map();
const ray = new THREE.Raycaster();
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let drag = null, pinch = 0, downPos = null, movedDist = 0;
function ndc(e) {
  // camera.projectionMatrix already includes zoom & setViewOffset,
  // so clientX/Y maps directly to [-1, 1] NDC with no manual offset.
  return new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
}

canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add('dragging');
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  downPos = {x: e.clientX, y: e.clientY};
  movedDist = 0;
  orbit.vaz = orbit.vel = look.vy = look.vp = 0;

  if (tab === 'arrange' && furnitureVisible && pointers.size === 1) {
    ray.setFromCamera(ndc(e), camera);
    const pickTargets = [];
    for (const u of Object.values(units)) {
      u.g.traverse(obj => { if (obj.isMesh && !obj.userData.isShadow) pickTargets.push(obj); });
    }
    const hit = ray.intersectObjects(pickTargets, false)[0];
    if (hit) {
      let o = hit.object;
      while (o && !units[o.name]) o = o.parent;
      if (o) {
        select(o.name);
        const p = new THREE.Vector3();
        ray.ray.intersectPlane(floorPlane, p);
        drag = {dx: o.position.x - p.x, dz: o.position.z - p.z};
      }
    }
  }
});

canvas.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x;
  const dy = e.clientY - p.y;
  p.x = e.clientX;
  p.y = e.clientY;
  movedDist += Math.hypot(dx, dy);

  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch) zoomBy(pinch / d);
    pinch = d;
    return;
  }

  if (drag && selected && units[selected]) {
    ray.setFromCamera(ndc(e), camera);
    const q = new THREE.Vector3();
    if (ray.ray.intersectPlane(floorPlane, q)) {
      const g = units[selected].g;
      g.position.x = THREE.MathUtils.clamp(q.x + drag.dx, -3.5, 2.2);
      g.position.z = THREE.MathUtils.clamp(q.z + drag.dz, -8.6, .4);
      refreshHelper();
      invalidate();
    }
    return;
  }

  if (movedDist > 4 && (autoWalk || walkMove)) {
    autoWalk = false;
    walkMove = null;
    walkQueue = [];
    updateModeLabel();
  }

  if (mode === 'orbit') {
    const daz = -dx * .0058;
    const del = dy * .0048;
    orbit.az += daz;
    orbit.el = THREE.MathUtils.clamp(orbit.el + del, .25, 1.55);
    orbit.vaz = daz * 42;
    orbit.vel = del * 42;
    applyOrbit();
  } else {
    const dyaw = dx * .0034;
    const dpitch = dy * .0034;
    look.yaw += dyaw;
    look.pitch = THREE.MathUtils.clamp(look.pitch + dpitch, -1.2, 1.0);
    look.vy = dyaw * 38;
    look.vp = dpitch * 38;
    applyLook();
  }
  invalidate();
});

for (const ev of ['pointerup', 'pointercancel']) {
  canvas.addEventListener(ev, e => {
    const wasTap = ev === 'pointerup' && pointers.size === 1 && movedDist < 7 && downPos;
    pointers.delete(e.pointerId);
    pinch = 0;
    if (!pointers.size) canvas.classList.remove('dragging');
    if (drag) { drag = null; saveLayout(); return; }
    // Click/tap on floor in walkthrough mode glides smoothly to that spot
    if (wasTap && mode === 'walk' && tab !== 'arrange') {
      ray.setFromCamera(ndc(e), camera);
      const q = new THREE.Vector3();
      if (ray.ray.intersectPlane(floorPlane, q)) {
        if (q.x >= WALK_BOUNDS.minX - .5 && q.x <= WALK_BOUNDS.maxX + .5 && q.z >= WALK_BOUNDS.minZ - .5 && q.z <= WALK_BOUNDS.maxZ + .5) {
          walkToPoint(q.x, q.z);
        }
      }
    }
  });
}

function zoomBy(k) {
  if (mode === 'orbit') {
    orbit.rGoal = THREE.MathUtils.clamp(orbit.rGoal * k, 4, 30);
  } else {
    zoomGoal = THREE.MathUtils.clamp(zoomGoal * k, .55, 1.65);
    wideMode = zoomGoal > 1.25;
    syncWideBtn();
  }
  invalidate();
}
canvas.addEventListener('wheel', e => { e.preventDefault(); zoomBy(Math.exp(e.deltaY * .0011)); }, {passive: false});

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  setFov(baseFov);
  if (mode === 'orbit') applyOrbit();
  updateModeLabel();
  invalidate();
}
addEventListener('resize', resize);

// ---------- virtual touch joystick for mobile ----------
(() => {
  const joy = $('#joystick');
  const knob = $('#joy-knob');
  if (!joy || !knob) return;
  let joyId = null;
  const maxR = 29;
  const reset = () => {
    joyId = null;
    dpad.f = 0;
    dpad.s = 0;
    knob.style.transform = 'translate(0px,0px)';
  };
  const update = e => {
    const r = joy.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) { dx = dx / dist * maxR; dy = dy / dist * maxR; }
    knob.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)`;
    dpad.s = dx / maxR;
    dpad.f = -dy / maxR;
    autoWalk = false;
    walkMove = null;
    walkQueue = [];
    invalidate();
  };
  joy.addEventListener('pointerdown', e => {
    e.stopPropagation();
    joy.setPointerCapture(e.pointerId);
    joyId = e.pointerId;
    update(e);
  });
  joy.addEventListener('pointermove', e => {
    if (e.pointerId !== joyId) return;
    e.stopPropagation();
    update(e);
  });
  for (const ev of ['pointerup', 'pointercancel']) {
    joy.addEventListener(ev, e => {
      if (e.pointerId !== joyId) return;
      e.stopPropagation();
      reset();
    });
  }
})();

// ---------- render loop: draws only when something changes ----------
let last = performance.now(), frames = 0, spent = 0;
function loop(now) {
  const dt = Math.min(.05, (now - last) / 1000);
  last = now;

  // Smooth waypoint walk / room-to-room glide
  if (walkMove) {
    walkMove.t = Math.min(1, walkMove.t + dt / walkMove.dur);
    const t = walkMove.t;
    const k = t * t * (3 - 2 * t);
    stepPhase += dt * 7.2;
    const bob = Math.sin(stepPhase) * .018 * Math.sin(t * Math.PI);
    camera.position.lerpVectors(walkMove.from, walkMove.to, k);
    camera.position.y = EYE_Y + bob;
    look.yaw = THREE.MathUtils.lerp(walkMove.yawFrom, walkMove.yawTo, k);
    look.pitch = THREE.MathUtils.lerp(walkMove.pitchFrom, walkMove.pitchTo, k);
    applyLook();
    if (t >= 1) {
      camera.position.y = EYE_Y;
      walkMove = walkQueue.shift() || null;
      if (!walkMove && autoWalk) autoPause = .85;
    }
    dirty = true;
  } else if (autoWalk && mode === 'walk') {
    autoPause -= dt;
    if (autoPause <= 0) {
      autoIdx = (autoIdx + 1) % AUTO_WALK_ORDER.length;
      const next = WALK_STOPS.find(s => s.id === AUTO_WALK_ORDER[autoIdx]);
      if (next) walkToStop(next, true);
    }
    dirty = true;
  }

  // Continuous WASD / D-pad walking with silky velocity damping
  if (mode === 'walk' && !walkMove) {
    const inF = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0) + dpad.f;
    const inS = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0) + dpad.s;
    const len = Math.hypot(inF, inS);
    const goalF = len > 0 ? (inF / len) * walkSpeed : 0;
    const goalS = len > 0 ? (inS / len) * walkSpeed : 0;
    const vLerp = 1 - Math.exp(-9 * dt);
    walkVel.x += (goalF - walkVel.x) * vLerp;
    walkVel.y += (goalS - walkVel.y) * vLerp;
    const spd = walkVel.length();
    if (spd > .01) {
      _fwd.set(-Math.sin(look.yaw), 0, -Math.cos(look.yaw));
      _right.set(Math.cos(look.yaw), 0, -Math.sin(look.yaw));
      camera.position.addScaledVector(_fwd, walkVel.x * dt);
      camera.position.addScaledVector(_right, walkVel.y * dt);
      resolveCollisions(camera.position);
      stepPhase += dt * (4.5 + spd * 2.2);
      camera.position.y = EYE_Y + Math.sin(stepPhase) * .014 * Math.min(1, spd / walkSpeed);
      dirty = true;
    }
  }

  // Smooth inertia when released
  const damp = Math.exp(-8.5 * dt);
  if (!pointers.size && !drag) {
    if (mode === 'orbit' && (Math.abs(orbit.vaz) > .01 || Math.abs(orbit.vel) > .01)) {
      orbit.az += orbit.vaz * dt;
      orbit.el = THREE.MathUtils.clamp(orbit.el + orbit.vel * dt, .25, 1.55);
      orbit.vaz *= damp;
      orbit.vel *= damp;
      applyOrbit();
      dirty = true;
    } else if (mode === 'walk' && !walkMove && (Math.abs(look.vy) > .01 || Math.abs(look.vp) > .01)) {
      look.yaw += look.vy * dt;
      look.pitch = THREE.MathUtils.clamp(look.pitch + look.vp * dt, -1.2, 1.0);
      look.vy *= damp;
      look.vp *= damp;
      applyLook();
      dirty = true;
    }
  }

  // Smooth zoom easing
  const zLerp = 1 - Math.exp(-12 * dt);
  if (mode === 'orbit' && Math.abs(orbit.rGoal - orbit.r) > .005) {
    orbit.r += (orbit.rGoal - orbit.r) * zLerp;
    applyOrbit();
    dirty = true;
  } else if (mode === 'walk' && Math.abs(zoomGoal - zoom) > .0008) {
    zoom += (zoomGoal - zoom) * zLerp;
    setFov(baseFov);
    dirty = true;
  }

  // Fade floor click marker
  if (ringFade > 0 && walkRing) {
    ringFade = Math.max(0, ringFade - dt * 1.4);
    walkRing.material.opacity = ringFade * .75;
    const sc = 1 + (1 - ringFade) * .6;
    walkRing.scale.set(sc, sc, 1);
    dirty = true;
  }

  if (anim) {
    anim.t = Math.min(1, anim.t + dt / .75);
    const k = anim.t * anim.t * (3 - 2 * anim.t);
    for (const m of anim.moves) {
      m.u.g.position.x = THREE.MathUtils.lerp(m.from.x, m.to.x, k);
      m.u.g.position.z = THREE.MathUtils.lerp(m.from.z, m.to.z, k);
      m.u.g.rotation.y = THREE.MathUtils.lerp(m.from.a, m.to.a, k);
    }
    if (anim.t >= 1) { anim = null; saveLayout(); }
    dirty = true;
  }

  if (Math.abs(uNight.value - nightTarget) > .001) {
    const step = dt * 1.45;
    uNight.value = nightTarget > uNight.value ? Math.min(nightTarget, uNight.value + step) : Math.max(nightTarget, uNight.value - step);
    const n = uNight.value;
    const mid = Math.sin(Math.min(1, n) * Math.PI) * .35;
    scene.background.copy(DAY_BG).lerp(NIGHT_BG, n).lerp(GOLDEN_BG, mid * Math.max(0, uWarmth.value));
    scene.environmentIntensity = .75 - .55 * n;
    syncDimmables();
    ceiling.material.color.set('#d9d6d0').lerp(new THREE.Color('#4a3b2e'), n);
    dirty = true;
  } else if (uNight.value !== nightTarget) {
    uNight.value = nightTarget;
  }

  if (dirty) {
    dirty = false;
    ceiling.visible = camera.position.y < 3.4;
    if (mirror) mirror.visible = camera.position.y < 3.4;
    skyMeshes.forEach(s => { s.visible = camera.position.y < 5.0; });
    cutaway();
    frame();
    renderer.render(scene, camera);
    if (walkMove) {
      frames++;
      spent += dt;
      if (frames >= 45) {
        const fps = frames / spent;
        const next = fps < 40 ? Math.max(1, ratio - .25) : fps > 57 ? Math.min(maxRatio, ratio + .25) : ratio;
        if (next !== ratio) {
          ratio = next;
          renderer.setPixelRatio(ratio);
          resize();
        }
        frames = spent = 0;
      }
    }
  }
  requestAnimationFrame(loop);
}

load().then(t => {
  tour = t;
  Object.assign(style, localStorageGet('style') || {});
  applyStyle();
  const savedLight = localStorageGet('light');
  if (savedLight) Object.assign(light, savedLight);
  restoreLayout();
  resize();
  enterWalkImmediate(WALK_STOPS[0]);
  panel();
  renderer.compile(scene, camera);
  applyLight(false);
  requestAnimationFrame(loop);

  // Quietly preload night textures after idle so Day/Night switch is instant
  setTimeout(() => { ensureNightMaps().catch(() => {}); }, 1200);

  $('#status').textContent = 'Ready';
  $('#load').style.width = '100%';
  $('#enter-walk').disabled = $('#enter-explore').disabled = false;

  $('#enter-walk').onclick = () => {
    $('#intro').classList.add('gone');
    tab = 'walk';
    enterWalkImmediate(WALK_STOPS[0]);
    if (innerWidth <= 640) setSidebarOpen(false);
    panel();
  };
  $('#enter-explore').onclick = () => {
    $('#intro').classList.add('gone');
    tab = 'views';
    orbitMode();
    panel();
  };

  const q = new URLSearchParams(location.search);
  if (q.has('view')) {
    $('#intro').style.display = 'none';
    tab = 'views';
    panel();
    const v = tour.views.find(x => x.id === q.get('view'));
    if (v) showView(v);
    if (q.has('theme')) {
      const th = THEMES[q.get('theme')];
      if (th) { ['walls', 'floor', 'sofa', 'wood', 'accent'].forEach((k, i) => style[k] = th[i]); applyStyle(); }
    }
    if (q.has('night')) setNight(true);
    if (q.has('layout') && LAYOUTS[q.get('layout')]) applyLayout(q.get('layout'), false);
  }
}).catch(e => {
  console.error(e);
  $('#status').textContent = 'Could not load: ' + e.message;
  const hint = $('#file-hint');
  if (hint && location.protocol === 'file:') hint.hidden = false;
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js');
}
