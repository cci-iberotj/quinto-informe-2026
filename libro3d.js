// Libro 3D · WebGL (Three.js r169)
// Modelo: el lomo es un segmento de grosor T que gira con la proporción de hojas pasadas; cada hoja
// nace de su punto en el lomo, sube por el medianil (curva que se resuelve para caer justo a la altura
// que le toca en su pila) y queda plana. Al pasar, la hoja interpola entre su forma de reposo derecha
// e izquierda y se curva: la orilla va por delante y la esquina de abajo un poco más (como al tomarla).
// Sólo se dibujan como hojas la de encima de cada pila y las que van en el aire; el resto de cada pila
// es un bloque con cantos rayados cuyo grosor sale de las hojas que tiene. Se dibuja sólo cuando algo cambia.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = s => document.querySelector(s);
const LH = Math.ceil(106 / 2) + 1;           // hojas 0…53 (0 = portada; k = págs. 2k-1 y 2k)
const NL = LH + 1;                           // + contraportada (hoja 54)
const W = 1, HP = 1;                         // la página es cuadrada; unidades = ancho de página
const T = 0.05, CT = 0.0019, DT = (T - 2 * CT) / (NL - 2);   // ≈1 cm de lomo para 21.6 cm
const esTapa = i => i === 0 || i === NL - 1;
const th = i => esTapa(i) ? CT : DT;
const S_OFF = new Float32Array(NL); { let a = 0; for (let i = 0; i < NL; i++) { S_OFF[i] = a + th(i) / 2; a += th(i); } }
const G = 0.13, NU = 48, NV = 10;            // G = largo del medianil
const US = new Float32Array(NU + 1), FM = new Float32Array(NU), DU = new Float32Array(NU), WM = new Float32Array(NU);
for (let k = 0; k <= NU; k++) US[k] = W * Math.pow(k / NU, 1.6);   // más muestras cerca del lomo
let NG = 0;
for (let k = 0; k < NU; k++) {
  const um = (US[k] + US[k + 1]) / 2; DU[k] = US[k + 1] - US[k];
  FM[k] = um < G ? (1 - um / G) ** 2 : 0; if (FM[k] > 0) NG = k + 1;
  WM[k] = Math.pow(um / W, 1.5);
}
const caras = i => i === 0 ? [0, -1] : i === NL - 1 ? [-2, -3] : [2 * i - 1, 2 * i];
const hojaDe = p => p === 0 || p === -1 ? 0 : p < -1 ? NL - 1 : (p % 2 ? (p + 1) / 2 : p / 2);
const esAtras = p => p === -1 || p === -3 || (p > 0 && p % 2 === 0);

// ángulo inicial que hace que la curva del medianil gane exactamente dz de altura
function delta(dz) {
  let lo = -1.5, hi = 1.5;
  for (let it = 0; it < 24; it++) {
    const m = (lo + hi) / 2; let g = 0;
    for (let k = 0; k < NG; k++) g += Math.sin(m * FM[k]) * DU[k];
    if (g < dz) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}
function curvaReposo(ox, oz, hx, hz, ztop, lado) {
  const d = delta(ztop - hz); let x = hx, z = hz; ox[0] = x; oz[0] = z;
  for (let k = 0; k < NU; k++) {
    const s = d * FM[k], a = lado > 0 ? s : Math.PI - s;
    x += Math.cos(a) * DU[k]; z += Math.sin(a) * DU[k]; ox[k + 1] = x; oz[k + 1] = z;
  }
}

// ── estado ──
let renderer, scene, camera, cont, libro, sombra, espina, raf = 0, visible = false, listo = false, sucio = true;
let BLANCO, ROJO, AO, matCanto, matTapa, fuenteLista;
const tt = new Float32Array(NL), an = new Array(NL).fill(null);
const DER = [], IZQ = [], AIRE = [], LADO = new Int8Array(NL), ZT = new Float32Array(NL), OX = new Float32Array(NU + 1), OZ = new Float32Array(NU + 1);
let hN = 0, dur = 900;
const activas = new Map(), libres = [], cuerpos = { 1: [], '-1': [] };
const tex = new Map();          // p → {t, firma}: página compuesta (1024 px), ya subida a la tarjeta
const minis = new Map();        // p → textura de 180 px: se ve al instante mientras llega la buena
const subir = [];               // compuestas listas, esperando subir a la tarjeta (una por cuadro, sin trabar la vuelta)
const quiereComp = new Map();   // p → firma, por componer
let componiendo = 0, cuadro = 0;
const VISTAS = { cenital: { pol: .02, az: 0, zoom: 1.04 }, mesa: { pol: .62, az: -.14, zoom: 1.16 }, mano: { pol: 1.0, az: -.34, zoom: 1.14 } };
const VL = Object.assign({ modo: 'mesa' }, VISTAS.mesa, JSON.parse(localStorage.getItem('libro3d') || '{}'));
const guardaVL = () => localStorage.setItem('libro3d', JSON.stringify(VL));
let camAnim = null;
const reducido = matchMedia('(prefers-reduced-motion: reduce)').matches;

function lienzo(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function texCanvas(c, rep) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}
function texMesa() {
  const [c, g] = lienzo(256, 256), im = g.createImageData(256, 256);
  for (let i = 0; i < im.data.length; i += 4) { const v = 226 + Math.random() * 22 | 0; im.data[i] = v; im.data[i + 1] = v - 5; im.data[i + 2] = v - 12; im.data[i + 3] = 255; }
  g.putImageData(im, 0, 0); g.globalAlpha = .06;
  for (let i = 0; i < 380; i++) { g.strokeStyle = Math.random() < .5 ? '#3a2d20' : '#fff'; g.beginPath(); const x = Math.random() * 256, y = Math.random() * 256; g.moveTo(x, y); g.lineTo(x + Math.random() * 34 - 17, y + Math.random() * 5 - 2.5); g.stroke(); }
  const t = texCanvas(c, true); t.repeat.set(16, 16); return t;
}
function texCanto() {   // 16 hojas por mosaico: cada una con su tono y su raya
  const [c, g] = lienzo(64, 64);
  for (let i = 0; i < 16; i++) { const v = 236 + Math.random() * 14 | 0; g.fillStyle = `rgb(${v},${v - 3},${v - 10})`; g.fillRect(0, i * 4, 64, 4); g.fillStyle = 'rgba(110,95,75,.32)'; g.fillRect(0, i * 4 + 3, 64, 1); }
  for (let i = 0; i < 46; i++) { g.fillStyle = `rgba(60,45,30,${Math.random() * .05})`; g.fillRect(Math.random() * 64, 0, 1 + Math.random() * 2, 64); }
  return texCanvas(c, true);
}
function texAO() {      // oclusión del medianil: el papel recibe menos luz ambiente cerca del lomo
  const [c, g] = lienzo(256, 4), gr = g.createLinearGradient(0, 0, 256, 0);
  gr.addColorStop(0, '#4a4a4a'); gr.addColorStop(.03, '#9a9a9a'); gr.addColorStop(.1, '#e6e6e6'); gr.addColorStop(.2, '#fff'); gr.addColorStop(.97, '#fff'); gr.addColorStop(1, '#ececec');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 4); const t = new THREE.CanvasTexture(c); return t;
}
function texSombra() {
  const [c, g] = lienzo(256, 256); g.filter = 'blur(16px)'; g.fillStyle = 'rgba(40,28,16,.85)'; g.fillRect(40, 40, 176, 176);
  return new THREE.CanvasTexture(c);
}

function init() {
  cont = $('#hEscena');
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  cont.prepend(renderer.domElement);
  scene = new THREE.Scene();
  const fondo = new THREE.Color('#cbc2b5'); scene.background = fondo; scene.fog = new THREE.Fog(fondo, 5, 14);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; scene.environmentIntensity = .5;
  camera = new THREE.PerspectiveCamera(30, 1, .05, 40);
  const luz = new THREE.DirectionalLight(0xfff3e4, 2.3); luz.position.set(-1.5, 3.1, 1.25); luz.castShadow = true;
  Object.assign(luz.shadow.camera, { left: -1.7, right: 1.7, top: 1.5, bottom: -1.5, near: .5, far: 8 });
  luz.shadow.mapSize.set(2048, 2048); luz.shadow.bias = -.0004; luz.shadow.normalBias = .012;
  scene.add(luz, luz.target, new THREE.HemisphereLight(0xfffaf2, 0x9a8b76, .5));
  const mesa = new THREE.Mesh(new THREE.PlaneGeometry(30, 30).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#dcd3c6', map: texMesa(), roughness: .93 }));
  mesa.receiveShadow = true; scene.add(mesa);
  sombra = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: texSombra(), transparent: true, depthWrite: false, opacity: .5 }));
  sombra.position.y = .0006; scene.add(sombra);
  libro = new THREE.Group(); scene.add(libro);
  BLANCO = new THREE.DataTexture(new Uint8Array([246, 244, 239, 255]), 1, 1); BLANCO.colorSpace = THREE.SRGBColorSpace; BLANCO.needsUpdate = true;
  ROJO = new THREE.DataTexture(new Uint8Array([200, 16, 46, 255]), 1, 1); ROJO.colorSpace = THREE.SRGBColorSpace; ROJO.needsUpdate = true;
  AO = texAO();
  matCanto = new THREE.MeshStandardMaterial({ map: texCanto(), roughness: .9, side: THREE.DoubleSide });
  matTapa = new THREE.MeshPhysicalMaterial({ color: '#C8102E', roughness: .42, clearcoat: .5, clearcoatRoughness: .3, side: THREE.DoubleSide });
  for (const s of [1, -1]) for (let r = 0; r < 3; r++) cuerpos[s].push(new Cuerpo());
  espina = nuevaEspina();
  fuenteLista = document.fonts.load('700 100px Alverata').catch(() => { });
  // controles
  new ResizeObserver(redimensiona).observe(cont);
  let x0, y0, a0, p0, mov = false, activo = false;
  cont.addEventListener('pointerdown', ev => { if (ev.button !== 0 || ev.target.closest('.nav')) return; activo = true; mov = false; x0 = ev.clientX; y0 = ev.clientY; a0 = VL.az; p0 = VL.pol; });
  addEventListener('pointermove', ev => {
    if (!activo) return; const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!mov && Math.hypot(dx, dy) > 5) { mov = true; cont.classList.add('arrastra'); camAnim = null; }
    if (mov) { VL.az = Math.max(-.9, Math.min(.9, a0 - dx * .005)); VL.pol = Math.max(.02, Math.min(1.25, p0 - dy * .004)); VL.modo = ''; marcaModo(); colocaCamara(); pedir(); }
  });
  addEventListener('pointerup', ev => {
    if (!activo) return; activo = false; cont.classList.remove('arrastra');
    if (mov) { guardaVL(); return; }
    clicLibro(ev);
  });
  cont.addEventListener('wheel', ev => { ev.preventDefault(); VL.zoom = Math.max(.42, Math.min(1.7, VL.zoom * (ev.deltaY < 0 ? 1 / 1.08 : 1.08))); colocaCamara(); pedir(); guardaVL(); }, { passive: false });
  document.querySelectorAll('#hModo button').forEach(b => b.onclick = () => vista(b.dataset.m));
  $('#hVel').oninput = ev => dur = +ev.target.value; dur = +$('#hVel').value;
  $('#hBarra').oninput = ev => va(+ev.target.value);
  $('#hAnt').onclick = () => paso(-1); $('#hSig').onclick = () => paso(1);
}

function marcaModo() { document.querySelectorAll('#hModo button').forEach(b => b.classList.toggle('on', b.dataset.m === VL.modo)); }
function vista(m) { const b = VISTAS[m]; if (!b) return; camAnim = { t0: performance.now(), a: { pol: VL.pol, az: VL.az, zoom: VL.zoom }, b }; VL.modo = m; marcaModo(); pedir(); }
function colocaCamara() {
  const f = Math.tan(camera.fov * Math.PI / 360), dist = Math.max(.6 / f, 1.1 / (f * camera.aspect)) * VL.zoom;
  const tx = 0, ty = T * .4, tz = .03;
  camera.position.set(tx + dist * Math.sin(VL.pol) * Math.sin(VL.az), ty + dist * Math.cos(VL.pol), tz + dist * Math.sin(VL.pol) * Math.cos(VL.az));
  camera.lookAt(tx, ty, tz);
}
function redimensiona() {
  const w = cont.clientWidth, h = cont.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); colocaCamara(); pedir();
}
const ray = new THREE.Raycaster(), plano = new THREE.Plane(new THREE.Vector3(0, 1, 0), -T / 2), pt = new THREE.Vector3();
function clicLibro(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1), camera);
  if (!ray.ray.intersectPlane(plano, pt)) return;
  const x = pt.x - libro.position.x;
  if (Math.abs(pt.z) > .62 || x < -1.08 || x > 1.08) return;
  if (hN === 0) paso(1); else if (hN === NL) paso(-1); else paso(x >= 0 ? 1 : -1);
}

// ── hojas, bloques y lomo ──
function nuevaHoja() {
  const geo = new THREE.BufferGeometry(), n = (NU + 1) * (NV + 1);
  const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  for (let j = 0; j <= NV; j++) for (let k = 0; k <= NU; k++) { const i = j * (NU + 1) + k; uv[i * 2] = US[k] / W; uv[i * 2 + 1] = j / NV; }
  const idx = []; for (let j = 0; j < NV; j++) for (let k = 0; k < NU; k++) { const a = j * (NU + 1) + k, b = a + 1, c = a + NU + 1, d = c + 1; idx.push(a, b, c, c, b, d); }
  geo.setIndex(idx); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const mk = (side, brillo) => {
    const m = brillo ? new THREE.MeshPhysicalMaterial({ map: BLANCO, side, roughness: .4, clearcoat: .55, clearcoatRoughness: .28, aoMap: AO, aoMapIntensity: .5 })
      : new THREE.MeshStandardMaterial({ map: BLANCO, side, roughness: .5, aoMap: AO, aoMapIntensity: .9 });
    m.shadowSide = THREE.DoubleSide; return m;
  };
  const e = { geo, pos, mF: mk(THREE.FrontSide, 0), mFg: mk(THREE.FrontSide, 1), mB: mk(THREE.BackSide, 0), mBg: mk(THREE.BackSide, 1), leaf: -1 };
  e.f = new THREE.Mesh(geo, e.mF); e.b = new THREE.Mesh(geo, e.mB);
  e.f.castShadow = true; e.f.receiveShadow = e.b.receiveShadow = true;
  e.f.frustumCulled = e.b.frustumCulled = false; libro.add(e.f, e.b); return e;
}
function mapas(e, cerca) {
  const [pf, pb] = caras(e.leaf);
  e.f.material = pf === 0 ? e.mFg : e.mF; e.b.material = pb === -3 ? e.mBg : e.mB;
  e.f.material.map = texDe(pf, cerca); e.b.material.map = texDe(pb, cerca);
}
class Cuerpo {
  constructor() {
    const nv = (NU + 1) * 4 + 8; this.P = new Float32Array(nv * 3); this.U = new Float32Array(nv * 2);
    for (const k of ['lx', 'lz', 'ux', 'uz']) this[k] = new Float32Array(NU + 1);
    const idx = [], tira = b => { for (let k = 0; k < NU; k++) { const a = b + 2 * k; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } };
    tira(0); tira((NU + 1) * 2); const q = (NU + 1) * 4; idx.push(q, q + 1, q + 2, q + 2, q + 1, q + 3, q + 4, q + 5, q + 6, q + 6, q + 5, q + 7);
    this.geo = new THREE.BufferGeometry(); this.geo.setIndex(idx);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.P, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.U, 2).setUsage(THREE.DynamicDrawUsage));
    this.m = new THREE.Mesh(this.geo, matCanto); this.m.castShadow = this.m.receiveShadow = true; this.m.frustumCulled = false; this.m.visible = false; libro.add(this.m);
  }
  arma(rep) {
    const { P, U, lx, lz, ux, uz } = this; let v = 0;
    const put = (x, y, z, a, b) => { P[v * 3] = x; P[v * 3 + 1] = y; P[v * 3 + 2] = z; U[v * 2] = a; U[v * 2 + 1] = b; v++; };
    for (const Z of [HP / 2, -HP / 2]) for (let k = 0; k <= NU; k++) { put(lx[k], lz[k], Z, US[k], 0); put(ux[k], uz[k], Z, US[k], rep); }
    { const k = NU; put(lx[k], lz[k], HP / 2, 0, 0); put(ux[k], uz[k], HP / 2, 0, rep); put(lx[k], lz[k], -HP / 2, 1, 0); put(ux[k], uz[k], -HP / 2, 1, rep); }
    for (let q = 0; q < 4; q++) put(lx[0], lz[0], 0, 0, 0);
    this.geo.attributes.position.needsUpdate = this.geo.attributes.uv.needsUpdate = true; this.geo.computeVertexNormals();
  }
}
function nuevaEspina() {
  const NS = 14, geo = new THREE.BufferGeometry(), P = new Float32Array((NS + 1) * 2 * 3), idx = [];
  for (let s = 0; s < NS; s++) { const a = s * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  geo.setIndex(idx); geo.setAttribute('position', new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage));
  const m = new THREE.Mesh(geo, matTapa); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; libro.add(m);
  return { m, geo, P, NS };
}

// ── texturas de página: la página + las fotos elegidas con su encuadre + lo que va encima ──
const C = 1024;
// versión para compartir: las páginas llegan ya compuestas (pliegos/N.jpg) y no hace falta el servidor ni las fotos
const FIJAS = window.PAGINAS_FIJAS || null;
const lienzoComp = lienzo(C, C);
// la versión con PIN pone window.TRAER (baja y descifra); la normal baja tal cual
const traer = window.TRAER || (async url => { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.blob(); });
async function bmp(url) { return createImageBitmap(await traer(url)); }   // se decodifica fuera del hilo principal
const fotos = new Map();        // ruta → promesa de ImageBitmap (una foto a doble página se baja una vez)
function foto(ruta) {
  let pr = fotos.get(ruta);
  if (pr) { fotos.delete(ruta); fotos.set(ruta, pr); return pr; }
  pr = bmp('api/vista?ruta=' + encodeURIComponent(ruta)); pr.catch(() => fotos.delete(ruta)); fotos.set(ruta, pr);
  if (fotos.size > 10) fotos.delete(fotos.keys().next().value);
  return pr;
}
const esPagina = p => p >= 1 && p <= D.paginas;
function firma(p) {             // lo que decide cómo se ve la página: si no cambió, no se vuelve a componer
  if (FIJAS || !esPagina(p)) return 'f';
  let f = SOBRE.has(p) ? 's' : '';
  for (const e of D.espacios) { const d = DEC[e.id]; if (d && d.elegida && d.tipo !== 'quitar' && enPagina(e, p)) f += '|' + e.id + d.elegida.ruta + JSON.stringify(d.encuadre || 0); }
  return f;
}
function aTextura(src, p) {
  const t = new THREE.Texture(src); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  if (esAtras(p)) { t.repeat.set(-1, 1); t.offset.set(1, 0); }
  t.needsUpdate = true; return t;
}
async function componer(p) {
  let base = null, capas = [], sobre = null;
  if (FIJAS) {
    const n = esPagina(p) ? p : p === 0 ? 'portada' : p === -3 ? 'contraportada' : null;
    if (n !== null) base = await bmp(`${FIJAS}${n}.jpg`).catch(() => null);
    if (p === 0 || p === -3) { if (base) { const t = aTextura(await createImageBitmap(base, { imageOrientation: 'flipY' }), p); base.close(); return t; } }
  } else if (esPagina(p)) {
    const L = D.lado, k = C / L;
    const ps = D.espacios.map(e => { const d = DEC[e.id]; if (!d || !d.elegida || d.tipo === 'quitar') return null; const b = enPagina(e, p); if (!b) return null; return foto(d.elegida.ruta).then(im => ({ b: b.map(v => v * k), d, im }), () => null); });
    [base, capas, sobre] = await Promise.all([bmp(`paginas/${p}.jpg`), Promise.all(ps), SOBRE.has(p) ? bmp(`paginas_sobre/${p}.png`).catch(() => null) : null]);
  } else if ((p === 0 || p === -3) && window.TAPAS_FIJAS) {
    // en línea no hay Alverata: las tapas llegan ya dibujadas
    const b = await bmp(`${window.TAPAS_FIJAS}${p === 0 ? 'portada' : 'contraportada'}.jpg`).catch(() => null);
    if (b) { const t = aTextura(await createImageBitmap(b, { imageOrientation: 'flipY' }), p); b.close(); return t; }
  } else if (p === 0 || p === -3) await fuenteLista;
  // de aquí en adelante todo es sincrónico: un solo lienzo sirve para todas
  const [c, g] = lienzoComp; g.save(); g.clearRect(0, 0, C, C);
  if (p === 0 || p === -3) {
    g.fillStyle = '#C8102E'; g.fillRect(0, 0, C, C); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (p === 0) { g.font = `700 ${C * .125 | 0}px Alverata, Georgia, serif`; g.letterSpacing = `${C * .01 | 0}px`; g.fillText('PORTADA', C / 2 + C * .005, C / 2); }
    else { g.globalAlpha = .8; g.font = `600 ${C * .032 | 0}px Alverata, Georgia, serif`; g.letterSpacing = `${C * .006 | 0}px`; g.fillText('CONTRAPORTADA', C / 2, C / 2); }
  } else if (!base) { g.fillStyle = '#F4F1EB'; g.fillRect(0, 0, C, C); }
  else {
    g.drawImage(base, 0, 0, C, C); base.close();
    for (const r of capas) {
      if (!r) continue;
      const [x0, y0, x1, y1] = r.b, w = x1 - x0, h = y1 - y0, en = r.d.encuadre || { x: 50, y: 50, z: 1 };
      const iw = r.im.width, ih = r.im.height, s = Math.max(w / iw, h / ih), dw = iw * s, dh = ih * s;
      const ox = (w - dw) * en.x / 100, oy = (h - dh) * en.y / 100, px = w * en.x / 100, py = h * en.y / 100;   // object-fit:cover + object-position + scale con su origen
      g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
      g.drawImage(r.im, x0 + px + (ox - px) * en.z, y0 + py + (oy - py) * en.z, dw * en.z, dh * en.z); g.restore();
    }
    if (sobre) { g.drawImage(sobre, 0, 0, C, C); sobre.close(); }
  }
  g.restore();
  return aTextura(await createImageBitmap(c, { imageOrientation: 'flipY' }), p);
}
function bombea() {             // compone de dos en dos, primero las más cercanas a la hoja abierta
  while (componiendo < 2 && quiereComp.size) {
    let p = null, dmin = 1e9; for (const q of quiereComp.keys()) { const dd = Math.abs(hojaDe(q) - hN); if (dd < dmin) { dmin = dd; p = q; } }
    const f = quiereComp.get(p); quiereComp.delete(p);
    if (dmin > 4) continue;     // ya se alejó: no vale la pena
    componiendo++;
    componer(p).then(t => { subir.push({ p, t, f }); pedir(); }, () => { }).finally(() => { componiendo--; bombea(); });
  }
}
function pideComp(p) {
  const r = tex.get(p), f = firma(p);
  if (r && r.f === f) return;
  if (subir.some(x => x.p === p && x.f === f)) return;
  quiereComp.set(p, f); bombea();
}
function mini(p) {
  let t = minis.get(p); if (t !== undefined) return t;
  minis.set(p, null);
  const url = esPagina(p) ? (FIJAS ? `${FIJAS}mini/${p}.jpg` : `paginas_mini/${p}.jpg`) : null;
  if (url) traer(url).then(b => createImageBitmap(b, { imageOrientation: 'flipY' }))
    .then(b => { minis.set(p, aTextura(b, p)); sucio = true; pedir(); }, () => { });
  return null;
}
function texDe(p, cerca) {
  const r = tex.get(p); if (cerca) pideComp(p);
  if (r) return r.t;
  if (p === 0 || p === -3) return ROJO;
  return mini(p) || BLANCO;
}
function suelta(t) { if (t.image && t.image.close) t.image.close(); t.dispose(); }
function subeUna() {            // sube a la tarjeta lo compuesto, primero lo más cercano; mientras pasa una hoja, una cada tres cuadros
  for (let i = subir.length - 1; i >= 0; i--) { const x = subir[i]; if (Math.abs(hojaDe(x.p) - hN) > 4 || x.f !== firma(x.p)) { suelta(x.t); subir.splice(i, 1); } }
  if (!subir.length) return false;
  if (an.some(Boolean) && cuadro % 3) return true;
  for (let n = an.some(Boolean) ? 1 : 2; n > 0 && subir.length; n--) {
    let k = 0; subir.forEach((x, i) => { if (Math.abs(hojaDe(x.p) - hN) < Math.abs(hojaDe(subir[k].p) - hN)) k = i; });
    const { p, t, f } = subir.splice(k, 1)[0];
    renderer.initTexture(t); if (t.image.close) t.image.close();   // ya está en la tarjeta: se suelta la copia en memoria
    const viejo = tex.get(p); if (viejo) viejo.t.dispose();
    tex.set(p, { t, f }); sucio = true;
  }
  poda(); return subir.length > 0;
}
function poda() {
  if (tex.size <= 18) return;
  const usadas = new Set(); for (const e of activas.values()) caras(e.leaf).forEach(p => usadas.add(p));
  [...tex.keys()].filter(p => !usadas.has(p)).sort((a, b) => Math.abs(hojaDe(b) - hN) - Math.abs(hojaDe(a) - hN))
    .slice(0, tex.size - 14).forEach(p => { tex.get(p).t.dispose(); tex.delete(p); });
}
function precarga() {
  for (const p of quiereComp.keys()) if (Math.abs(hojaDe(p) - hN) > 4) quiereComp.delete(p);
  for (const d of [0, -1, 1, -2, 2]) { const i = hN + d; if (i >= 0 && i < NL) caras(i).forEach(p => pideComp(p)); }
}

// ── animación ──
const suave = p => (1 - Math.cos(Math.PI * p)) / 2;
function avanza(now) {
  let vivo = false;
  for (let i = 0; i < NL; i++) {
    const a = an[i]; if (!a) continue; vivo = true;
    if (now < a.t0) continue;
    const p = Math.min(1, (now - a.t0) / a.dur); a.p = p; tt[i] = a.from + (a.to - a.from) * suave(p); sucio = true;
    if (p >= 1) { tt[i] = a.to; an[i] = null; }
  }
  return vivo;
}
// curvatura de la hoja en vuelo: crece y se apaga con la vuelta; si se regresa a media vuelta, parte de la que traía
const curva = a => a.sg * Math.sin(Math.PI * a.p) + a.c0 * (1 - a.p) ** 2;
function lanza(k, to, t0, d) {
  const a = an[k], from = tt[k];
  if (a && a.p !== undefined) { an[k] = { from, to, t0: performance.now(), dur: d * Math.max(.3, Math.abs(to - from)), p: 0, sg: Math.sign(to - from), c0: curva(a) }; return; }
  if (a) { an[k] = null; if (from === to) return; }
  if (from === to) return;
  an[k] = { from, to, t0, dur: reducido ? 1 : d, sg: Math.sign(to - from), c0: 0 };
}
function va(n) {
  n = Math.max(0, Math.min(NL, Math.round(n))); if (n === hN) return;
  const now = performance.now(), pasos = Math.abs(n - hN), d = pasos > 3 ? Math.max(420, dur * .55) : dur, espera = pasos > 1 ? Math.min(160, 1400 / pasos) : 0;
  let i = 0;
  if (n > hN) for (let k = hN; k < n; k++, i++) lanza(k, 1, now + i * espera, d);
  else for (let k = hN - 1; k >= n; k--, i++) lanza(k, 0, now + i * espera, d);
  hN = n; etiqueta(); precarga(); sucio = true; pedir();
}
function paso(d) { va(hN + d); }

function actualiza() {
  let suma = 0; for (let i = 0; i < NL; i++) suma += tt[i];
  // el lomo gira con la portada (cerrado → abierto) y con la contraportada; abierto, queda plano sobre la mesa,
  // así ninguna bisagra queda por encima de las páginas que ya están en su pila
  const psi = suma <= 1 ? Math.PI / 2 * suma : suma >= NL - 1 ? Math.PI / 2 * (1 + suma - (NL - 1)) : Math.PI / 2, cz = (T / 2) * Math.abs(Math.cos(psi)), dx = -Math.sin(psi), dz = Math.cos(psi);
  const hx = i => dx * (T / 2 - S_OFF[i]), hz = i => cz + dz * (T / 2 - S_OFF[i]);
  libro.position.x = suma < 1 ? -.5 * (1 - suma) : suma > NL - 1 ? .5 * (suma - (NL - 1)) : 0;
  const der = DER, izq = IZQ, aire = AIRE; der.length = izq.length = aire.length = 0;
  for (let i = 0; i < NL; i++) { const a = an[i], quieto = !a || a.p === undefined; LADO[i] = 0; if (quieto && tt[i] === 0) { der.push(i); LADO[i] = 1; } else if (quieto && tt[i] === 1) { izq.push(i); LADO[i] = -1; } else aire.push(i); }
  der.reverse();
  const zt = ZT; let acc = 0;
  for (const i of der) { acc += th(i); zt[i] = acc; } acc = 0;
  for (const i of izq) { acc += th(i); zt[i] = acc; }
  // bloques de cada pila, por tramos (tapa / páginas / tapa)
  for (const [lista, s] of [[der, 1], [izq, -1]]) {
    const cs = cuerpos[s]; cs.forEach(c => c.m.visible = false);
    let n = 0;
    for (let a = 0; a < lista.length;) {
      const tipo = esTapa(lista[a]); let b = a; while (b + 1 < lista.length && esTapa(lista[b + 1]) === tipo) b++;
      const c = cs[n++], lo = lista[a], hi = lista[b];
      curvaReposo(c.lx, c.lz, hx(lo), hz(lo), zt[lo] - th(lo), s);
      curvaReposo(c.ux, c.uz, hx(hi), hz(hi), zt[hi], s);
      c.m.material = tipo ? matTapa : matCanto; c.arma((b - a + 1) / 16); c.m.visible = true; a = b + 1;
    }
  }
  // hojas visibles: la de encima de cada pila y las que van en el aire
  const quiere = []; if (der.length) quiere.push(der[der.length - 1]); if (izq.length) quiere.push(izq[izq.length - 1]); quiere.push(...aire);
  for (const [i, e] of activas) if (!quiere.includes(i)) { e.f.visible = e.b.visible = false; e.leaf = -1; libres.push(e); activas.delete(i); }
  const ox = OX, oz = OZ;
  for (const i of quiere) {
    let e = activas.get(i); if (!e) { e = libres.pop() || nuevaHoja(); activas.set(i, e); e.leaf = i; }
    e.f.visible = e.b.visible = true;
    const P = e.pos, enAire = LADO[i] === 0; mapas(e, Math.abs(i - hN) <= 2);
    if (!enAire) {
      curvaReposo(ox, oz, hx(i), hz(i), zt[i], tt[i] === 0 ? 1 : -1);
      for (let j = 0; j <= NV; j++) { const Z = (.5 - j / NV) * HP; for (let k = 0; k <= NU; k++) { const v = (j * (NU + 1) + k) * 3; P[v] = ox[k]; P[v + 1] = oz[k]; P[v + 2] = Z; } }
    } else {
      // a la derecha, debajo van las de número mayor (en reposo o en vuelo); a la izquierda, las de número menor
      let zR = th(i), zL = th(i); for (let m = i + 1; m < NL; m++) if (LADO[m] !== -1) zR += th(m); for (let m = 0; m < i; m++) if (LADO[m] !== 1) zL += th(m);
      const x0 = hx(i), z0 = hz(i), dR = delta(zR - z0), dL = delta(zL - z0), a = an[i], e2 = tt[i];
      const k0 = (esTapa(i) ? .22 : .95) * curva(a);
      for (let j = 0; j <= NV; j++) {
        const vv = j / NV, ka = k0 * (1 + .5 * (.5 - vv)), Z = (.5 - vv) * HP; let x = x0, z = z0;
        let v = j * (NU + 1) * 3; P[v] = x; P[v + 1] = z; P[v + 2] = Z;
        for (let k = 0; k < NU; k++) {
          // el doblez nunca pasa de la postura de reposo de cada pila: si pasara, el borde se hundiría bajo la hoja de encima
          // y al aterrizar «aparecería» de golpe
          const ang = Math.min(Math.PI - dL * FM[k], Math.max(dR * FM[k], (1 - e2) * dR * FM[k] + e2 * (Math.PI - dL * FM[k]) + ka * WM[k]));
          x += Math.cos(ang) * DU[k]; z += Math.sin(ang) * DU[k]; v += 3; P[v] = x; P[v + 1] = z; P[v + 2] = Z;
        }
      }
    }
    e.geo.attributes.position.needsUpdate = true; e.geo.computeVertexNormals();
  }
  // lomo: une la cara exterior de las dos tapas y se abomba hacia afuera (cerrado) o queda plano (abierto)
  const fx = hx(0) + dx * CT / 2, fz = hz(0) + dz * CT / 2, bx = hx(NL - 1) - dx * CT / 2, bz = hz(NL - 1) - dz * CT / 2;
  const nx = -Math.cos(psi), nz = -Math.sin(psi), bul = .16 * T * Math.abs(Math.cos(psi)) + .002, E = espina;
  for (let s = 0; s <= E.NS; s++) {
    const u = s / E.NS, x = bx + (fx - bx) * u + nx * bul * Math.sin(Math.PI * u), z = bz + (fz - bz) * u + nz * bul * Math.sin(Math.PI * u);
    E.P.set([x, z, HP / 2, x, z, -HP / 2], s * 6);
  }
  E.geo.attributes.position.needsUpdate = true; E.geo.computeVertexNormals();
  // sombra de contacto bajo el libro
  const l = -Math.min(1, suma), r = Math.min(1, NL - suma);
  sombra.position.x = libro.position.x + (l + r) / 2; sombra.scale.set((r - l) * 1.3 + .1, 1, HP * 1.3);
}

function frame(now) {
  raf = 0; if (!visible) return; cuadro++;
  const vivo = avanza(now), quedan = subeUna();
  if (camAnim) {
    const p = Math.min(1, (now - camAnim.t0) / 700), e = 1 - Math.pow(1 - p, 3);
    for (const k of ['pol', 'az', 'zoom']) VL[k] = camAnim.a[k] + (camAnim.b[k] - camAnim.a[k]) * e;
    colocaCamara(); if (p >= 1) { camAnim = null; guardaVL(); }
  }
  if (sucio) { sucio = false; actualiza(); }
  renderer.render(scene, camera);
  if (!listo) { listo = true; $('#hAviso').hidden = true; }
  if (vivo || camAnim || quedan) pedir();
}
function pedir() { if (!raf && visible) raf = requestAnimationFrame(frame); }
function etiqueta() {
  let t;
  if (hN === 0) t = 'Portada'; else if (hN === NL) t = 'Contraportada';
  else { const iz = 2 * (hN - 1), de = 2 * hN - 1; t = [iz >= 1 && iz <= D.paginas ? 'pág. ' + iz : null, de >= 1 && de <= D.paginas ? 'pág. ' + de : null].filter(Boolean).join(' · ') || 'Interior'; }
  $('#hPag').textContent = t; $('#hBarra').max = NL; $('#hBarra').value = hN;
}

// ── lo que usa la página ──
export function abrir(n) {
  if (!renderer) init();
  visible = true;
  for (const [p, r] of tex) if (r.f !== firma(p)) { r.t.dispose(); tex.delete(p); }   // sólo se rehace lo que cambió
  hN = Math.max(0, Math.min(NL, n)); for (let i = 0; i < NL; i++) { tt[i] = i < hN ? 1 : 0; an[i] = null; }
  marcaModo(); etiqueta(); precarga(); redimensiona(); sucio = true; pedir();
}
export function pausa() { visible = false; if (raf) cancelAnimationFrame(raf); raf = 0; for (let i = 0; i < NL; i++) if (an[i]) { tt[i] = an[i].to; an[i] = null; } sucio = true; }
export function hoja() { return hN; }
export function _estado() { return { compuestas: tex.size, minis: [...minis.values()].filter(Boolean).length, porSubir: subir.length, porComponer: quiereComp.size, enVuelo: an.filter(Boolean).length, hojas: activas.size + libres.length, gpu: renderer.info.memory, llamadas: renderer.info.render.calls }; }
export { paso, va };
