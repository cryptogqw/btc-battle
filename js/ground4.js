// 空战版地表（KIT/04，assets/air/k4/terrain.json）：11 张 240×720 像素画地图按航线首尾循环（荒漠 → 炼油工业区 → 废弃机场 → 草原 → 密林 → 珊瑚群岛 → 外海 → 海岸 → 货运港 → 城区 → 冰原 → 荒漠……），
// 相邻地图的接缝是画好的，所以顺序固定。每张地图按画面宽度等比放大（像素保持锐利），一段 = 3 个画面宽的飞行距离。
// 海陆遮罩决定地面敌人放哪（海上舰炮、陆上高炮 / 导弹车 / 坦克）、残骸落水还是触地；每段有一处 ₿ 雕像和一处旧战场舰骸（地图布景），
// 实际击毁的母舰（Boss、被吃掉的卖墙）在坠落处留下重残骸，按航线坐标记在本机（最多 64 处），绕一圈回来还能看到。
// 世界坐标与 terrain.js 一致：d = 飞行距离（屏幕像素，往上递增），屏幕 y = H - (d - scroll)。
import { hash32, makeRng } from './airkit.js?v=20b9a9c4';

const TYPE = { dunes: 'desert', works: 'oil', airfield: 'airbase', grass: 'plain', forest: 'plain', reef: 'islands', ocean: 'sea', coast: 'coast', harbor: 'port', city: 'city', ice: 'snow' }; // → 配乐主题、Boss 选舰用的地貌类型
const SMOKY = { works: 4, harbor: 2, city: 3 }; // 有烟囱冒烟的地貌（每段几处）
let G4 = null;
export async function loadGround4(base = 'assets/air/k4/') { // 分两批：海陆遮罩 + 开头两段地图到了就能开画，其余地图和布景边飞边下（G4.all = 全部到齐）
  if (G4) return G4;
  const data = await (await fetch(base + 'terrain.json', { cache: 'no-cache' })).json(), img = {}, masks = {}, frames = {};
  const load = (k) => new Promise((ok, bad) => { const s = data.sprites[k], im = new Image(); im.onload = () => { img[k] = im; if (s.frames) frame(k, s); ok(); }; im.onerror = () => bad(new Error('KIT/04 ' + s.file)); im.src = base + s.file; });
  const frame = (k, s) => { const im = img[k], fw = im.naturalWidth / s.frames; frames[k] = Array.from({ length: s.frames }, (_, i) => { const c = document.createElement('canvas'); c.width = fw; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, i * fw, 0, fw, im.naturalHeight, 0, 0, fw, im.naturalHeight); return c; }); }
  const first = new Set(data.sectors.map((s) => s.mask).concat(data.sectors.slice(0, 2).map((s) => s.map)));
  await Promise.all([...first].map(load));
  for (const sec of data.sectors) { const im = img[sec.mask], c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0); const D = x.getImageData(0, 0, c.width, c.height).data, a = new Uint8Array(c.width * c.height); for (let i = 0; i < a.length; i++) a[i] = D[i * 4] > 127 ? 1 : 0; masks[sec.id] = { w: c.width, h: c.height, a }; }
  const all = Promise.all(Object.keys(data.sprites).filter((k) => !first.has(k)).map((k) => load(k).catch((e) => console.warn('KIT/04 素材缺失', e))));
  G4 = { data, img, masks, frames, all };
  return G4;
}

const mod = (v, n) => ((v % n) + n) % n;
export class Ground4 {
  constructor(K, W, u, seed) {
    this.K = K; this.W = W; this.u = u; this.seed = seed; this.g4 = true;
    this.n = K.data.sectors.length; this.span = W * K.data.mapSize[1] / K.data.mapSize[0]; this.cycle = this.span * this.n; this.CH = this.span;
  }
  sec(i) { return this.K.data.sectors[mod(i, this.n)]; }
  idx(d) { return Math.floor(d / this.span); }
  seg(d) { const s = this.sec(this.idx(d)); return { type: TYPE[s.id] || 'plain', id: s.id, name: s.name }; }
  setMood() {} // 航线固定（接缝是画好的），攻城情绪不再改地貌
  surface(x, d) { // 'sea' | 'land'
    const s = this.sec(this.idx(d)), m = this.K.masks[s.id], loc = mod(d, this.span) / this.span;
    const px = Math.min(m.w - 1, Math.max(0, Math.floor(x / this.W * m.w))), py = Math.min(m.h - 1, Math.max(0, Math.floor((1 - loc) * m.h)));
    return m.a[py * m.w + px] ? 'sea' : 'land';
  }
  sites(i) { // 第 i 段（绝对序号）的地图布景：₿ 雕像 + 旧战场舰骸
    const s = this.sec(i), m = s.monument, w = s.wreck;
    return [{ kind: 'monument', id: m.sprite, x: m.x * this.W, d: (i + m.local) * this.span, width: m.width * this.W, rot: 0 }, { kind: 'wreck', id: 'wreck-' + w.family, family: w.family, x: w.x * this.W, d: (i + w.local) * this.span, width: w.width * this.W, rot: w.rotation || 0 }];
  }
  spawns(i) { // 第 i 段的地面敌人和烟囱：按海陆遮罩放，避开雕像 / 舰骸；同一段每次经过都一样
    const r = makeRng(hash32(this.seed + ':g4:' + i)), s = this.sec(i), out = [], emit = [], keep = this.sites(i);
    const free = (x, d, pad) => keep.every((k) => Math.abs(k.x - x) > k.width * 0.5 + pad || Math.abs(k.d - d) > k.width * 0.35 + pad);
    for (let n = 0, tries = 0; n < 4 + Math.floor(r() * 4) && tries < 60; tries++) {
      const x = this.W * (0.08 + r() * 0.84), d = (i + 0.06 + r() * 0.88) * this.span; if (!free(x, d, 24 * this.u)) continue;
      const sea = this.surface(x, d) === 'sea'; out.push({ x, d, kind: sea ? 'naval' : ['aa', 'sam', 'tank'][Math.floor(r() * 3)] }); n++;
    }
    for (let n = 0, tries = 0; n < (SMOKY[s.id] || 0) && tries < 30; tries++) { const x = this.W * (0.06 + r() * 0.88), d = (i + 0.05 + r() * 0.9) * this.span; if (this.surface(x, d) === 'land' && free(x, d, 10 * this.u)) { emit.push({ x, d, kind: s.id === 'works' && n === 0 ? 'fire' : 'smoke' }); n++; } }
    return { spawns: out, emit };
  }
}
