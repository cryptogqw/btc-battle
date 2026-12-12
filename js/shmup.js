// 空战版（竖版街机飞行射击；?mode=air 或战场左下角按钮切换）：多军 = 画面下方的巨型战机，空军 = 从上方不断涌来的大小敌机。
// 纵轴就是价格：战机的高度 = 现价在近 5 分钟高低区间里的位置（涨 → 往上压，跌 → 往下退）；卖墙 / 买墙按挂单价格画在同一根价格轴上，
// 价格涨到卖墙 → 战机顶到空中战舰跟前，墙被吃掉 → 战舰爆炸。
// 主动买单 → 战机火力（小单机炮、中单导弹、大单激光、巨鲸全屏炸弹）；主动卖单 → 敌机（小单战斗机、中单炮艇、大单轰炸机、巨鲸空中要塞）和敌方弹幕。
// 接口与 Battle / GLBattle 相同（见 README 第五节），app.js 按模式二选一。
// 敌机、Boss 由 airkit.js 用部件随机拼装（每架都可能不同），地面由 terrain.js 按块无限生成（海洋 / 海岸 / 陆地 / 工厂 / 机场 / 港口 / 城市……）。
// 现阶段全部是程序绘制的占位图；旗舰、僚机、卖墙战舰仍在本文件的 ART 里，手绘素材到位后替换。
import { t as tr } from './i18n.js?v=29f80a12';
import { clamp, lerp, rand, TAU, makeGlow, makeSmoke } from './battle.js?v=29f80a12';
import { skyState } from './daynight.js?v=29f80a12';
import { buildAircraft, buildBoss, turretTex, hash32, loadKit, getKit, kitCanvas, loadKit2, loadKit3, loadLo, useLoKit } from './airkit.js?v=29f80a12';
import { loadGround4, Ground4 } from './ground4.js?v=29f80a12';
import { Terrain } from './terrain.js?v=29f80a12';
const QL = [{ res: 2, k: 1, cap: 900, cloud: 1 }, { res: 1.5, k: 0.7, cap: 600, cloud: 0.75 }, { res: 1.25, k: 0.5, cap: 400, cloud: 0.5 }, { res: 1, k: 0.35, cap: 260, cloud: 0.35 }]; // 画质四档：渲染分辨率上限、粒子生成比例、粒子上限、云量
const PIXI_URL = './vendor/pixi.js?v=29f80a12';

// ---------- 小工具 ----------
const pick2 = (a) => a[(Math.random() * a.length) | 0];
function rng32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function mk(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
const mixNum = (a, b, k) => { const f = (s) => Math.round(lerp((a >> s) & 255, (b >> s) & 255, k)); return (f(16) << 16) | (f(8) << 8) | f(0); };
function fmtPx(p) {
  if (!p) return '--';
  const d = p >= 1000 ? 0 : p >= 10 ? 2 : p >= 1 ? 3 : p >= 0.01 ? 5 : 8;
  return p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
const fmtM = (u) => u >= 1e6 ? '$' + (u / 1e6).toFixed(u >= 1e7 ? 0 : 1) + 'M' : '$' + Math.round(u / 1e3) + 'K';

// 对象池：每帧按顺序取用，用不完的隐藏
class Pool {
  constructor(P, parent, tex, blend) { this.P = P; this.parent = parent; this.tex = tex; this.blend = blend; this.items = []; this.n = 0; }
  begin() { this.n = 0; }
  get(tex) {
    let s = this.items[this.n];
    if (!s) { s = new this.P.Sprite(tex || this.tex); s.anchor.set(0.5); if (this.blend) s.blendMode = this.blend; this.parent.addChild(s); this.items.push(s); }
    const t = tex || this.tex; if (s.texture !== t) s.texture = t;
    s.visible = true; s.alpha = 1; s.rotation = 0; s.tint = 0xffffff; s.anchor.set(0.5);
    this.n++; return s;
  }
  end() { for (let i = this.n; i < this.items.length; i++) this.items[i].visible = false; }
}

// ---------- 程序绘制的占位美术（俯视、机头朝上；敌机渲染时旋转 180°） ----------
function metal(x, cx, w, c) {
  const g = x.createLinearGradient(cx - w, 0, cx + w, 0);
  g.addColorStop(0, c[0]); g.addColorStop(0.27, c[1]); g.addColorStop(0.44, c[2]); g.addColorStop(0.58, c[1]); g.addColorStop(1, c[0]); return g;
}
function sym(x, cx, pts, fill, line = 'rgba(6,10,20,0.8)', lw = 2) { // 左右对称的多边形：pts 是右半边轮廓（x 为离中线的距离）
  x.beginPath(); x.moveTo(cx + pts[0][0], pts[0][1]);
  for (const p of pts) x.lineTo(cx + p[0], p[1]);
  for (let i = pts.length - 1; i >= 0; i--) x.lineTo(cx - pts[i][0], pts[i][1]);
  x.closePath(); x.fillStyle = fill; x.fill(); if (line) { x.lineWidth = lw; x.strokeStyle = line; x.stroke(); }
}
function oval(x, cx, cy, rx, ry, fill, line) { x.beginPath(); x.ellipse(cx, cy, rx, ry, 0, 0, TAU); x.fillStyle = fill; x.fill(); if (line) { x.strokeStyle = line; x.lineWidth = 2; x.stroke(); } }
function canopy(x, cx, cy, rx, ry, tint) {
  const g = x.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry); g.addColorStop(0, '#f2fdff'); g.addColorStop(0.3, tint); g.addColorStop(1, '#081028');
  oval(x, cx, cy, rx, ry, g, 'rgba(0,0,0,0.75)');
}
function pod(x, px, py, w, h, c) { const g = x.createLinearGradient(px - w / 2, 0, px + w / 2, 0); g.addColorStop(0, c[0]); g.addColorStop(0.45, c[2]); g.addColorStop(1, c[0]); x.beginPath(); x.roundRect(px - w / 2, py, w, h, w * 0.45); x.fillStyle = g; x.fill(); x.lineWidth = 2; x.strokeStyle = 'rgba(6,10,20,0.8)'; x.stroke(); }
function turret(x, px, py, r, twin) {
  x.fillStyle = '#0c0d10'; if (twin) { x.fillRect(px - r * 0.45, py - r * 1.9, r * 0.28, r * 1.6); x.fillRect(px + r * 0.17, py - r * 1.9, r * 0.28, r * 1.6); } else x.fillRect(px - r * 0.16, py - r * 2, r * 0.32, r * 1.7);
  const g = x.createRadialGradient(px - r * 0.3, py - r * 0.3, 1, px, py, r); g.addColorStop(0, '#8a909c'); g.addColorStop(1, '#23262d');
  oval(x, px, py, r, r, g, 'rgba(0,0,0,0.85)');
}
function glowDot(x, px, py, r, col) { const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, '#fff'); g.addColorStop(0.35, col); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2); }
const GUN = ['#17191e', '#454b57', '#a3abb9'], RED = ['#4a0a0a', '#a81f19', '#ff6b47'], DARK = ['#101114', '#2d3139', '#6d7482'];

const ART = {
  // 多军旗舰：巨型战机（蓝白机身、金色涂装）
  player() {
    const W = 420, H = 370, cx = 210, c = mk(W, H), x = c.getContext('2d');
    const steel = ['#22355e', '#7a95c9', '#e6efff'], dark = ['#121c36', '#384e84', '#8aa3d8'];
    sym(x, cx, [[0, 118], [70, 150], [196, 236], [204, 264], [150, 272], [40, 258], [0, 258]], metal(x, cx, 205, steel));
    x.strokeStyle = '#f6c945'; x.lineWidth = 5; for (const s of [1, -1]) { x.beginPath(); x.moveTo(cx + s * 46, 152); x.lineTo(cx + s * 188, 238); x.stroke(); }
    x.strokeStyle = 'rgba(10,20,40,0.35)'; x.lineWidth = 1.5; for (const s of [1, -1]) for (const k of [0.35, 0.6, 0.8]) { x.beginPath(); x.moveTo(cx + s * 40, 258 - 2); x.lineTo(cx + s * (40 + 150 * k), 258 - 2 - 0 + (k * 10)); x.stroke(); }
    for (const s of [1, -1]) { pod(x, cx + s * 197, 196, 15, 82, dark); glowDot(x, cx + s * 197, 200, 9, s > 0 ? '#44ff88' : '#ff4455'); }
    for (const s of [1, -1]) { oval(x, cx + s * 128, 228, 14, 14, '#1d4fd8', '#f6c945'); oval(x, cx + s * 128, 228, 6, 6, '#f6c945'); }
    sym(x, cx, [[0, 268], [34, 268], [104, 322], [106, 342], [34, 334], [0, 334]], metal(x, cx, 106, dark));
    for (const s of [1, -1]) { pod(x, cx + s * 62, 140, 36, 190, steel); oval(x, cx + s * 62, 146, 12, 7, '#0b0f1a'); oval(x, cx + s * 62, 330, 14, 8, '#191a22', 'rgba(0,0,0,0.9)'); oval(x, cx + s * 62, 330, 8, 4, '#ff9a3c'); }
    sym(x, cx, [[22, 92], [84, 126], [86, 140], [26, 134]], metal(x, cx, 86, steel));
    sym(x, cx, [[0, 4], [9, 22], [22, 70], [31, 140], [33, 262], [26, 330], [14, 352], [0, 354]], metal(x, cx, 34, ['#30467a', '#aabfe8', '#f6f9ff']));
    x.fillStyle = '#f6c945'; x.fillRect(cx - 3, 150, 6, 150); x.fillStyle = '#1d4fd8'; x.fillRect(cx - 9, 200, 18, 10);
    canopy(x, cx, 78, 11, 28, '#58c8ff');
    oval(x, cx, 352, 10, 5, '#191a22'); oval(x, cx, 352, 6, 3, '#ff9a3c');
    return { c, nose: [cx, 4], nozzles: [[cx - 62, 334], [cx + 62, 334], [cx, 356]], guns: [[cx - 197, 196], [cx + 197, 196], [cx - 62, 150], [cx + 62, 150]], pods: [[cx - 130, 230], [cx + 130, 230]] };
  },
  // 僚机（总攻时出现）
  wing() {
    const W = 130, H = 130, cx = 65, c = mk(W, H), x = c.getContext('2d'), steel = ['#22355e', '#7a95c9', '#e6efff'];
    sym(x, cx, [[0, 44], [60, 92], [62, 104], [10, 96]], metal(x, cx, 62, steel));
    sym(x, cx, [[8, 100], [30, 118], [30, 124], [8, 122]], metal(x, cx, 30, steel));
    sym(x, cx, [[0, 4], [7, 20], [11, 60], [10, 112], [0, 126]], metal(x, cx, 11, ['#30467a', '#aabfe8', '#f6f9ff']));
    x.fillStyle = '#f6c945'; for (const s of [1, -1]) x.fillRect(cx + s * 50 - 3, 86, 6, 10);
    canopy(x, cx, 34, 5, 12, '#58c8ff');
    return { c, nozzles: [[cx, 126]] };
  },
  // 小型战斗机（小额卖单）
  ship() {
    const W = 240, H = 460, cx = 120, c = mk(W, H), x = c.getContext('2d');
    for (const s of [1, -1]) for (const y of [190, 320]) { pod(x, cx + s * 86, y - 30, 28, 70, RED); oval(x, cx + s * 86, y + 36, 9, 5, '#ff7a2a'); }
    sym(x, cx, [[0, 0], [34, 40], [70, 120], [78, 330], [64, 420], [30, 452], [0, 456]], metal(x, cx, 78, GUN));
    sym(x, cx, [[0, 44], [24, 74], [48, 140], [52, 322], [40, 398], [0, 420]], metal(x, cx, 52, DARK));
    x.fillStyle = '#a81f19'; x.fillRect(cx - 52, 230, 104, 10); x.fillRect(cx - 50, 300, 100, 6);
    x.fillStyle = '#3a3f4a'; x.beginPath(); x.roundRect(cx - 30, 246, 60, 50, 8); x.fill(); x.strokeStyle = '#000'; x.lineWidth = 2; x.stroke();
    x.fillStyle = '#ffcf6a'; for (let i = 0; i < 5; i++) x.fillRect(cx - 22 + i * 10, 254, 5, 4);
    const T = [[0, 104], [0, 170], [0, 352], [0, 404]];
    for (const [dx, dy] of T) turret(x, cx + dx, dy, 18, true);
    return { c, guns: T.map(([dx, dy]) => [cx + dx, dy - 30]) };
  },
};

// 特效贴图
function texFx() {
  const vul = mk(12, 46), v = vul.getContext('2d'); { const g = v.createLinearGradient(0, 0, 0, 46); g.addColorStop(0, '#fff'); g.addColorStop(0.3, '#fff4b0'); g.addColorStop(0.7, 'rgba(255,190,60,0.6)'); g.addColorStop(1, 'rgba(255,140,20,0)'); v.fillStyle = g; v.beginPath(); v.roundRect(2, 0, 8, 46, 4); v.fill(); }
  const orb = (c0, c1, c2) => { const c = mk(32, 32), x = c.getContext('2d'), g = x.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, '#fff'); g.addColorStop(0.32, c0); g.addColorStop(0.62, c1); g.addColorStop(0.8, c2); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 32, 32); return c; };
  const mis = mk(12, 34), m = mis.getContext('2d'); m.fillStyle = '#d7dce6'; m.beginPath(); m.roundRect(3, 4, 6, 26, 3); m.fill(); m.fillStyle = '#e8402a'; m.beginPath(); m.moveTo(6, 0); m.lineTo(9, 6); m.lineTo(3, 6); m.fill(); m.fillStyle = '#7a8090'; m.fillRect(1, 24, 10, 4);
  const beam = mk(64, 4), b = beam.getContext('2d'); { const g = b.createLinearGradient(0, 0, 64, 0); g.addColorStop(0, 'rgba(60,160,255,0)'); g.addColorStop(0.25, 'rgba(60,170,255,0.7)'); g.addColorStop(0.45, '#e8fbff'); g.addColorStop(0.55, '#e8fbff'); g.addColorStop(0.75, 'rgba(60,170,255,0.7)'); g.addColorStop(1, 'rgba(60,160,255,0)'); b.fillStyle = g; b.fillRect(0, 0, 64, 4); }
  const ring = mk(256, 256), r = ring.getContext('2d'); { const g = r.createRadialGradient(128, 128, 0, 128, 128, 128); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.78, 'rgba(255,255,255,0)'); g.addColorStop(0.92, 'rgba(255,255,255,0.95)'); g.addColorStop(1, 'rgba(255,255,255,0)'); r.fillStyle = g; r.fillRect(0, 0, 256, 256); }
  const shield = mk(256, 256), s = shield.getContext('2d'); { const g = s.createRadialGradient(128, 128, 0, 128, 128, 128); g.addColorStop(0, 'rgba(120,200,255,0.02)'); g.addColorStop(0.7, 'rgba(120,200,255,0.08)'); g.addColorStop(0.9, 'rgba(170,230,255,0.6)'); g.addColorStop(1, 'rgba(170,230,255,0)'); s.fillStyle = g; s.fillRect(0, 0, 256, 256); }
  const band = mk(4, 64), d = band.getContext('2d'); { const g = d.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, 'rgba(80,180,255,0)'); g.addColorStop(0.4, 'rgba(80,190,255,0.55)'); g.addColorStop(0.5, '#eafcff'); g.addColorStop(0.6, 'rgba(80,190,255,0.55)'); g.addColorStop(1, 'rgba(80,180,255,0)'); d.fillStyle = g; d.fillRect(0, 0, 4, 64); }
  const line = mk(4, 32), l = line.getContext('2d'); { const g = l.createLinearGradient(0, 0, 0, 32); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, '#fff'); l.fillStyle = g; l.fillRect(1, 0, 2, 32); }
  const flame = mk(32, 64), f = flame.getContext('2d'); { const g = f.createRadialGradient(16, 12, 0, 16, 12, 52); g.addColorStop(0, '#fff'); g.addColorStop(0.15, '#bfe6ff'); g.addColorStop(0.4, 'rgba(70,140,255,0.6)'); g.addColorStop(1, 'rgba(40,80,255,0)'); f.fillStyle = g; f.beginPath(); f.ellipse(16, 20, 12, 44, 0, 0, TAU); f.fill(); }
  return {
    vul, mis, beam, ring, shield, band, line, flame,
    eb: orb('#ffd6f0', '#ff3c8c', 'rgba(160,0,60,0.6)'), ebBig: orb('#fff0c0', '#ff8a2a', 'rgba(170,40,0,0.6)'), pb: orb('#e0f6ff', '#58b4ff', 'rgba(20,60,200,0.5)'),
    fire: makeGlow(255, 150, 50), white: makeGlow(255, 245, 225), blue: makeGlow(90, 170, 255), red: makeGlow(255, 70, 60), smoke: makeSmoke(),
  };
}
// 海面（可无缝平铺）、岛屿、云
function texCloud(seed) {
  const c = mk(320, 180), x = c.getContext('2d'), r = rng32(seed);
  for (let i = 0; i < 22; i++) { const px = 50 + r() * 220, py = 60 + r() * 60, rad = 24 + r() * 40, g = x.createRadialGradient(px, py, 0, px, py, rad); g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(px - rad, py - rad, rad * 2, rad * 2); }
  return c;
}

// 敌机参数：生命值、绘制宽度（单位 u）、碰撞半径、分值
const KIND = {
  small: { hp: 3, w: 54, r: 22, boom: 0.8, sc: 0.56, thp: 0 },
  mid: { hp: 18, w: 92, r: 38, boom: 1.4, sc: 0.6, thp: 5 },
  heavy: { hp: 64, w: 150, r: 60, boom: 2.2, sc: 0.62, thp: 9 },
  boss: { hp: 420, w: 330, r: 120, boom: 4, sc: 0.95, thp: 22 },
  escort: { hp: 3, w: 40, r: 16, boom: 0.7, sc: 1, thp: 0 }, // KIT/03 母舰放出的舰载机
};
const SHIPS3 = ['iron', 'ivory', 'scythe', 'whale']; // KIT/03 母舰：铁幕 / 白垒 / 夜镰 / 潮鲸
const GROUND = { aa: { tur: 2, hp: 4, pal: 'olive', r: 9, img: 'GE1-turret' }, sam: { tur: 3, hp: 5, pal: 'olive', r: 9 }, tank: { tur: 0, hp: 3, pal: 'olive', r: 8, img: 'GE3-turret' }, naval: { tur: 1, hp: 4, pal: 'navy', r: 9 } }; // 地面目标 → 炮塔样式
const WIN = 5 * 60000; // 价格轴：近 5 分钟高低区间（15 分钟太长，平静时一分钟只动十几像素，看不出前进后退）
const SHIP_W = 105, SHIP_HH = SHIP_W * 880 / 480 / 2; // 程序占位卖墙战舰的绘制宽度、半高（单位 u，乘以档位缩放；只在 KIT/03 加载失败时用）
const WALL3_SPAN = 1.4; // 卖墙母舰（KIT/03）宽度 = 画面宽 × 1.4 × 档位缩放（0.85 / 1 / 1.25 → 1.2～1.75 屏宽）：比屏幕还大，左右来回巡航把整艘船轮流亮出来

export class ShmupBattle {
  constructor(canvas) {
    this.cv = canvas; this.air = true; this.gl = false;
    this.th = { small: 4000, shell: 50000, heavy: 250000, whale: 1e6 };
    this.activity = { blue: 0, red: 0 }; this.front = 0.5; this.frontTarget = 0.5; this.surge = null;
    this.wxT = { storm: 0, erupt: 0, blood: 0, glory: 0, fog: 0, tone: 0 }; this.wxv = { ...this.wxT };
    this.walls = []; this.WV = new Map();
    this.pq = { px: 0, k: 1, bars: null, hist: [], mid: 0, half: 0, hi: 0, lo: 0 };
    this.t = 0; this.rt = 0; this.shake = 0; this.flash = 0; this.flashCol = 0xffffff;
    this._clear();
    this.onScreen = true;
    this._init().catch((e) => console.warn('空战版初始化失败', e));
  }
  _clear() {
    this.E = []; this.PB = []; this.EB = []; this.FX = []; this.SM = []; this.DB = []; this.AN = []; this.beams = []; this.rings = []; this.clouds = []; this.G = []; this.kills = []; this.delay = [];
    this.wing = []; this.spawnCd = 0; this.idleCd = 1; this.fireCd = 0; this.waveCd = 0; this.lightCd = 6; this.shieldA = 0; this.warnT = 0; this.cele = null;
    this.EBM = []; this.PBM = []; this.sw = []; this.wrecks = []; this.falls = []; this.gpt = []; this.gct = []; this.spent = []; this.wreckLog = this.wreckLog || [];
    this.player = null; this.scroll = 0; this.squad = null; this.chunks = new Map(); this.emit = [];
  }
  async _init() {
    // 先开始下载飞机 / 地表图片，再去加载渲染引擎：两边同时下载，不再排队（手机上首屏能早几秒换上手绘飞机）
    const lo = loadLo().catch((e) => { console.warn('空战版首屏低清图集加载失败', e); return null; }); // 约 120 KB：低清旗舰 + 敌机部件，先开局
    const k1 = loadKit().catch((e) => console.warn('空战版手绘部件加载失败，使用程序占位', e));
    const k2 = loadKit2().catch((e) => { console.warn('空战版 KIT/02 加载失败，旗舰 / 特效继续用程序占位', e); return null; });
    const g4 = loadGround4().catch((e) => { console.warn('空战版 KIT/04 地表加载失败，继续用程序生成的地形', e); return null; });
    const P = await import(PIXI_URL);
    const glc = document.createElement('canvas'); glc.className = 'battle-gl'; glc.setAttribute('aria-hidden', 'true');
    this.cv.after(glc); this.cv.style.display = 'none'; this.glc = glc;
    const r0 = glc.getBoundingClientRect();
    // 画质档位（0 最高）：手机掉帧时自动降分辨率、减粒子和云；?q=0..3 可强制指定
    const qq = new URLSearchParams(location.search).get('q'); let q0 = 0;
    try { q0 = Math.max(0, (+localStorage.getItem('cw-air-q') || 0) - 1); } catch (e) { /* 无本地存储 */ } // 上次的档位先试高一档
    if (qq != null && QL[+qq]) { q0 = +qq; this.qLock = true; }
    this.q = q0; this.res = Math.min(window.devicePixelRatio || 1, QL[q0].res);
    this.R = await P.autoDetectRenderer({ preference: 'webgl', canvas: glc, width: Math.max(1, r0.width), height: Math.max(1, r0.height), resolution: this.res, antialias: true, background: '#0a2f52', autoDensity: false, powerPreference: 'high-performance', hello: false });
    this.P = P;
    const T = (c) => P.Texture.from(c, true);
    const fx = texFx(); this.tx = {}; for (const [k, v] of Object.entries(fx)) this.tx[k] = T(v);
    this.art = {}; for (const k of Object.keys(ART)) { const a = ART[k](); this.art[k] = { ...a, tex: T(a.c), w: a.c.width, h: a.c.height }; }
    // 手绘部件（assets/air）：最多等 4 秒，没到就先用程序占位，之后生成的飞机 / 地面自动换成手绘
    await Promise.race([Promise.all([k1, k2, g4]), lo.then((L) => new Promise((ok) => L && setTimeout(ok, 350))), new Promise((ok) => setTimeout(ok, 4000))]); // 高清全到（回访有缓存时）直接用高清；否则低清图集到了再等 0.35 秒就开局
    this.T = T; this.designs = new Map(); this.turTex = new Map(); this.worldSeed = hash32('cw' + Date.now()); this.siege = null;
    this.tx.cloud = [5, 9, 23].map((s) => T(texCloud(s)));
    // 图层（从下到上）
    const C = () => new P.Container(), st = this.stage = C(), world = this.world = C(); st.addChild(world);
    const L = this.L = {}; for (const k of ['ground', 'gsite', 'gun', 'gfall', 'cloudLo', 'shadow', 'band', 'ships', 'enemy', 'tur', 'pbul', 'player', 'fx', 'smoke', 'ebul', 'cloudHi', 'wx']) { L[k] = C(); world.addChild(L[k]); }
    const pool = (layer, tex, blend) => new Pool(P, L[layer], tex, blend);
    this.pl = {
      ground: pool('ground'), gun: pool('gun'), gunFx: pool('gun', this.tx.fire, 'add'), cloudLo: pool('cloudLo'), shadow: pool('shadow'), band: pool('band', this.tx.band, 'add'), bandFx: pool('band', this.tx.blue, 'add'),
      ships: pool('ships'), shipFx: pool('ships', this.tx.fire, 'add'), enemy: pool('enemy'), enemyFx: pool('enemy', this.tx.fire, 'add'), tur: pool('tur'),
      pbul: pool('pbul', this.tx.vul, 'add'), beam: pool('pbul', this.tx.beam, 'add'), mis: pool('pbul', this.tx.mis), player: pool('player'), playerFx: pool('player', this.tx.flame, 'add'),
      fx: pool('fx', this.tx.fire, 'add'), smoke: pool('smoke', this.tx.smoke), ebul: pool('ebul', this.tx.eb, 'add'), cloudHi: pool('cloudHi'), rain: pool('wx', this.tx.line, 'add'),
      bandTS: pool('band', null, 'add'), bandGen: pool('band'), shipTur: pool('ships'), beamTS: pool('pbul', null, 'add'), deb: pool('fx'), boom: pool('fx'),
      g4: pool('gsite'), g4air: pool('gfall'),
      k3w: pool('enemy'), k3eb: pool('ebul'), k3beam: pool('ebul', null, 'add'), k3pb: pool('pbul'), sw: pool('player'), swFx: pool('player', null, 'add'),
    };
    // 弹药贴图和显示缩放（乘 u）：先用程序画的，KIT/02 到了再换
    const A = (tex, s, ay = 0.5) => ({ tex, s, ay });
    this.ammo = { vul: A(this.tx.vul, 0.9, 0), pb: A(this.tx.pb, 0.55), mis: A(this.tx.mis, 1.1), eb: A(this.tx.eb, 0.6), ebD: A(this.tx.eb, 0.6), ebBig: A(this.tx.ebBig, 0.85), ebBigD: A(this.tx.ebBig, 0.85) };
    this.art.pose = { C: this.art.player, L: this.art.player, R: this.art.player, D: this.art.player };
    this.AN = [];
    const ov = (blend) => { const s = new P.Sprite(P.Texture.WHITE); s.blendMode = blend; L.wx.addChild(s); return s; };
    this.ovDark = ov('normal'); this.ovRed = ov('normal'); this.ovGold = ov('add'); this.ovFog = ov('normal'); this.ovFlash = ov('add');
    // HUD（价格轴、墙的标签、WARNING）用 DOM 叠加，文字清晰
    const hud = this.hud = document.createElement('div'); hud.className = 'air-hud'; glc.after(hud);
    hud.innerHTML = '<div class="ah-axis"><i class="ah-hi"></i><i class="ah-lo"></i><i class="ah-now"></i></div><div class="ah-warn">WARNING</div>';
    this.hudEl = { axis: hud.querySelector('.ah-axis'), hi: hud.querySelector('.ah-hi'), lo: hud.querySelector('.ah-lo'), now: hud.querySelector('.ah-now'), warn: hud.querySelector('.ah-warn'), tags: [] };
    glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); console.warn('空战版 WebGL 上下文丢失'); });
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(glc);
    if (window.IntersectionObserver) new IntersectionObserver((es) => { this.onScreen = es[es.length - 1].isIntersecting; }, { rootMargin: '60px' }).observe(glc);
    this.gl = true; this.ready = true; try { performance.mark('air-ready'); } catch (e) { /* 计时标记：开局 */ }
    this.resize();
    lo.then((L) => L && this._useLo(L)); // 先粗：低清旗舰 / 敌机部件（高清已到则跳过）
    k1.then(() => this._kitUpgrade()); // 后细：高清部件到了，把用低清拼的敌机款式重拼一遍、原地换上
    k2.then((K) => K && this._useKit2(K)); // 4 秒内没到也没关系，到了再换
    g4.then((K) => K && this._useG4(K)); // 地表：到了就换掉程序地形（首屏通常已经到了）
    loadKit3().then((K) => this._useKit3(K)).catch((e) => { this.k3fail = true; console.warn('空战版 KIT/03 加载失败，Boss 用部件拼装、卖墙用程序占位战舰', e); }); // 不阻塞首屏
  }
  // KIT/02：旗舰（4 个姿态）、僚机、卖墙战舰（完好 / 受损）、护盾带、弹药、爆炸序列帧、烟、碎片、云
  _useLo(L) { // 先粗后细：低清图集里的旗舰 4 姿态 + 僚机（锚点、尺寸和高清一样，按原图大小放大）；敌机部件先用低清的拼
    useLoKit(L.kit);
    if (this.k2 || !this.T) return; const T = this.T, part = (id) => L.k2parts[id];
    const plane = (id) => { const a = part(id).anchors, [w, h] = part(id).size, g = a.guns; return { tex: T(L.get('k2/' + id)), w, h, kit: true, lo: true, nose: a.nose, guns: [g[0], g[3], g[1], g[2]], pods: a.pylons, nozzles: a.exhaust }; };
    const pose = this.art.pose = { C: plane('P1'), L: plane('P1-L'), R: plane('P1-R'), D: plane('P1-D') }; this.art.player = pose.C;
    this.art.wing = { tex: T(L.get('k2/P2')), w: 256, h: 256, kit: true, lo: true, nozzles: part('P2').anchors.exhaust, guns: part('P2').anchors.guns };
  }
  _kitUpgrade() { // 高清 KIT/01 到了：用低清部件拼过的敌机款式按同一种子重拼（结构完全一样，只是更清楚），场上的飞机原地换图；地面炮塔贴图也重做
    const K = getKit(); if (!K || K.lo || !this.designs) return; const old = [];
    for (const [key, d] of this.designs) if (d.lo) { const i = key.indexOf(':'), kind = key.slice(0, i), seed = +key.slice(i + 1); const art = kind === 'boss' ? buildBoss(seed) : buildAircraft(kind, seed); art.tex = this.T(art.c); art.key = key; for (const e of this.E) if (e.art === d.art) e.art = art; old.push(d.art.tex); d.art = art; d.lo = false; }
    for (const k of [...this.turTex.keys()]) if (k.startsWith('kit:')) { old.push(this.turTex.get(k).tex); this.turTex.delete(k); }
    if (old.length) setTimeout(() => old.forEach((t) => t.destroy(true)), 1500);
  }
  _useKit2(K) {
    if (this.k2) return; if (this.art.player && this.art.player.lo) { const old = [...new Set(Object.values(this.art.pose).concat(this.art.wing).map((a) => a.tex))]; setTimeout(() => old.forEach((t) => t.destroy(true)), 1500); } // 低清旗舰换成高清
    const T = this.T, part = (id) => K.parts[id], tex = (id) => T(K.img[id]), an = (id) => part(id).anchors;
    const plane = (id) => { const a = an(id), [w, h] = part(id).size, g = a.guns; return { tex: tex(id), w, h, kit: true, nose: a.nose, guns: [g[0], g[3], g[1], g[2]], pods: a.pylons, nozzles: a.exhaust }; }; // guns 前两个 = 翼尖机炮（和程序版顺序一致）
    const pose = this.art.pose = { C: plane('P1'), L: plane('P1-L'), R: plane('P1-R'), D: plane('P1-D') }; this.art.player = pose.C;
    this.art.wing = { tex: tex('P2'), w: 256, h: 256, kit: true, nozzles: an('P2').exhaust, guns: an('P2').guns };
    const am = this.ammo, A = (id, s, ay = 0.5) => ({ tex: tex(id), s, ay });
    Object.assign(am, { vul: A('W1', 0.36, 0.25), pb: A('W2', 0.3), mis: A('W3', 0.27), eb: A('W6', 0.42), ebD: A('W6-D', 0.42), ebBig: A('W6-L', 0.3), ebBigD: A('W6-LD', 0.3) });
    this.tx.band2 = tex('B1'); this.tx.gen = tex('B2'); this.tx.beam2 = tex('W4'); this.tx.beamS = tex('W4-S'); this.tx.ring2 = tex('W5'); this.tx.shield2 = tex('W7');
    this.tx.muz = [tex('X5'), tex('X5-2')];
    this.tx.cloud = ['G4', 'G4-2', 'G4-3'].map(tex);
    this.tx.smokeK = ['X4', 'X4-2', 'X4-3'].map((id) => { const t = tex(id); t.cwBase = 190; return t; }); // 烟团内容约占 190px（程序烟是 64px 满幅）
    this.tx.deb = K.frames.X3.map((c) => T(c));
    this.boomF = { X1: K.frames.X1.map((c) => T(c)), X2: K.frames.X2.map((c) => T(c)) };
    this.k2 = K; try { performance.mark('air-hd'); } catch (e) { /* 计时标记：高清旗舰换上 */ }
  }
  _s(key, x, o) { if (this.snd) this.snd.fx(key, x == null ? 0.5 : x / this.W, o); } // 音效（x = 画面横坐标，决定左右声像）
  _pa() { const p = this.player; return (p && this.art.pose[p.pose || 'C']) || this.art.player; } // 旗舰当前姿态的贴图 + 挂点
  resize() {
    if (!this.R) return;
    const r = this.glc.getBoundingClientRect(); if (!r.width || !r.height) return;
    const oW = this.W, oH = this.H;
    this.W = r.width; this.H = r.height;
    this.u = clamp(Math.min(this.H / 720, this.W / 470), 0.42, 1.4);
    this.R.resize(this.W, this.H, this.res);
    for (const s of [this.ovDark, this.ovRed, this.ovGold, this.ovFog, this.ovFlash]) { s.width = this.W; s.height = this.H; }
    this.ovDark.tint = 0x0a1020; this.ovRed.tint = 0x6a0c04; this.ovGold.tint = 0xffc870; this.ovFog.tint = 0xd8e0ea; this.ovFlash.tint = 0xffffff;
    this.yTop = this.H * 0.34; this.yBot = this.H * 0.86;
    if (!this.ter || Math.abs(this.ter.W - this.W) > 1 || Math.abs(this.ter.u - this.u) > 0.01) this._newTerrain();
    if (!this.player) this.player = { x: this.W / 2, y: this.yBot + 60 * this.u, vx: 0, bank: 0, hit: 0 };
    else if (oW && oH) { const sx = this.W / oW, sy = this.H / oH; for (const o of [this.player, ...this.E, ...this.wing, ...this.sw]) { o.x *= sx; o.y *= sy; } }
  }

  // ---------- 数据接口（与 Battle 相同） ----------
  start() { if (this._raf) return; const f = (now) => { this._raf = requestAnimationFrame(f); this._frame(now); }; this._raf = requestAnimationFrame(f); }
  reset() { this._clear(); this.walls = []; this.WV.clear(); this.pq.hist = []; this.pq.px = 0; this.pq.mid = 0; if (this.W) this.resize(); this._syncTags(); }
  setThresholds(th) { Object.assign(this.th, th); }
  setActivity(blue, red) { this.activity.blue = clamp(blue, 0, 2); this.activity.red = clamp(red, 0, 2); }
  setFront(v) { this.frontTarget = clamp(v, 0, 1); }
  setSurge(side) { this.surge = side; }
  setWeather(w) { Object.assign(this.wxT, w); }
  setCamFollow() {}
  setWalls(w) { this.walls = w || []; }
  setSiege(s) { this.siege = s && s.side ? s.side : null; if (this.ter) this.ter.setMood(this.siege); } // 多头攻城 → 多飞过敌方工业区 / 基地；空头攻城 → 多在海上
  setCastle() {}
  seedMemory() {}
  clearMemory() {}
  // 价格轴：现价 + 分钟线（Chronicle.bars）；没有分钟线时用自己记的价格
  setPrice(px, k = 1, bars) {
    if (!px) return; const q = this.pq, now = Date.now();
    q.px = px; q.k = k; q.bars = bars;
    if (!q.hist.length || now - q.hist[q.hist.length - 1].t > 2000) q.hist.push({ t: now, p: px });
    while (q.hist.length && q.hist[0].t < now - WIN) q.hist.shift();
    let hi = px, lo = px;
    for (const h of q.hist) { if (h.p > hi) hi = h.p; if (h.p < lo) lo = h.p; }
    if (bars && bars.length) for (let i = bars.length - 1; i >= 0 && bars[i].t >= now - WIN; i--) { if (bars[i].h > hi) hi = bars[i].h; if (bars[i].l < lo) lo = bars[i].l; }
    if (hi / px > 1.2 || lo / px < 0.8) { hi = px; lo = px; } // 切币时分钟线还是旧币的
    const half = Math.max((hi - lo) / 2, px * 0.0004 * k) * 1.08; // 区间最窄 ±0.04%×k（BTC 约 ±$18），太平静时不至于被一两跳甩到顶
    q.hi = hi; q.lo = lo; q.mid = (hi + lo) / 2; q.half = half;
  }
  _yOf(p) { const q = this.pq; if (!q.half) return (this.yTop + this.yBot) / 2; return lerp(this.yBot, this.yTop, ((p - q.mid) / q.half + 1) / 2); }

  fire(side, usd) {
    if (!this.ready || !this.player) return;
    const th = this.th;
    if (side === 'buy') {
      if (this.sw.length && !this.sw[0].leave) { // 「侧风」截击机：中单追踪导弹、大单贯穿离子束、小单回旋月刃
        const sx = this.sw[0].x;
        if (usd >= th.heavy) { for (const w of this.sw) this._k3fire(w, 'c-beam', true); this._s('P07', sx, { vol: 0.6 }); }
        else if (usd >= th.shell) { for (const w of this.sw) this._k3fire(w, 'c-missile', true); this._s('P04', sx, { vol: 0.7 }); }
        else if (usd >= th.small && this.t > (this.arcT || 0)) { this.arcT = this.t + 0.7; for (const w of this.sw) this._k3fire(w, 'c-arc', true); this._s('P03', sx, { vol: 0.7 }); }
      }
      if (usd >= th.whale) this._bomb(usd);
      else if (usd >= th.heavy) this._laser(usd);
      else if (usd >= th.shell) this._missiles(clamp(Math.round(1 + usd / th.shell), 2, 8));
      else if (usd >= th.small) this.burst = Math.min(6, (this.burst || 0) + 1);
    } else {
      if (usd >= th.whale) this._spawn('boss', usd);
      else if (usd >= th.heavy) this._spawn('heavy');
      else if (usd >= th.shell) this._spawn('mid');
      else if (usd >= th.small && this.spawnCd <= 0 && this._count('small') < 16) { this._spawn('small'); this.spawnCd = 0.12; }
      if (usd >= th.small) this._enemyShoot(usd);
    }
  }
  celebrate(side) {
    this.cele = { side, t: 0 };
    if (side === 'blue') { let i = 0; for (const e of this.E) if (e.kind !== 'boss') this.delay.push({ t: 0.15 + (i++) * 0.09, fn: () => (e.hp = 0) }); this.flash = 0.5; this.flashCol = 0xfff0c0; }
    else { for (let k = 0; k < 3; k++) this.delay.push({ t: k * 0.5, fn: () => this._barrage() }); this.shake = 10; }
  }
  wallEvent(e) {
    const V = this.WV.get(e.id); if (!V || V.st !== 'up') return false;
    V.st = e.type; V.t0 = this.t;
    if (this.snd) { if (e.type === 'eaten') { this._s(V.side === 'red' ? 'W04' : 'W07', V.x, { force: true }); this.snd.stinger(V.side === 'red' ? 'shipSunk' : 'shieldBroken'); } else this._s(V.side === 'red' ? 'W05' : 'W08', V.x); }
    if (e.type === 'eaten') {
      if (V.side === 'red' && V.k3) { this._k3wallSink(V); this._g4wreck(V.k3, V.x, V.y, V.w * 0.53, 1.6); for (const sgn of [-1, 1]) this.delay.push({ t: 0.75, fn: () => this._g4fall({ art: this.G4K && this.G4K.data.families[V.k3].fragment, x: V.x + sgn * V.w * 0.14, y: V.y, vx: sgn * 50 * this.W / 480, w: this.W * 0.065 }) }); }
      else if (V.side === 'red') { for (let i = 0; i < 9; i++) this.delay.push({ t: i * 0.13, fn: () => this._explode(V.x + rand(-0.4, 0.4) * SHIP_W * this.u * V.sc, V.y + rand(-0.9, 0.9) * SHIP_HH * this.u * V.sc, rand(1, 2.2)) }); this.delay.push({ t: 1.2, fn: () => { this._explode(V.x, V.y, 4.5); this.shake = Math.max(this.shake, 12); this.onBoom && this.onBoom('red', 5); } }); }
      else { this.flash = 0.35; this.flashCol = 0x80c8ff; for (let i = 0; i < 40; i++) this._part(rand(0, this.W), V.y + rand(-8, 8), rand(-80, 80), rand(-160, 60), rand(0.6, 1.2), rand(6, 14), this.tx.blue); this.onBoom && this.onBoom('blue', 3); }
    }
    return true;
  }

  // ---------- 生成 ----------
  _count(kind) { let n = 0; for (const e of this.E) if (e.kind === kind) n++; return n; }
  _spawn(kind, usd) {
    const { W, H, u } = this, K = KIND[kind];
    const e = { kind, hp: K.hp, max: K.hp, t: 0, flash: 0, fireCd: rand(0.6, 1.6), r: K.r * u, w: K.w * u };
    const live = this.E.some((x) => x.kind === 'boss' && x.hp > 0), bt = kind === 'boss' && !live ? this._bossType() : null;
    if (bt) this._k3unit(e, bt); else if (kind !== 'boss' || !live) this._dress(e, kind === 'small' ? this._squadSeed() : hash32(kind + Math.random()));
    if (kind === 'small') {
      e.x = rand(W * 0.08, W * 0.92); e.y = -40 * u; e.path = Math.random() < 0.5 ? 'dive' : 'swoop'; e.vy = rand(110, 170) * u; e.ph = rand(0, TAU); e.amp = rand(30, 90) * u; e.x0 = e.x;
      if (e.path === 'swoop') { e.side = e.x < W / 2 ? 1 : -1; }
    } else if (kind === 'mid') { e.x = rand(W * 0.15, W * 0.85); e.y = -80 * u; e.ty = rand(H * 0.1, H * 0.3); e.stay = rand(8, 13); e.ph = rand(0, TAU); e.x0 = e.x; }
    else if (kind === 'heavy') { e.x = rand(W * 0.25, W * 0.75); e.y = -130 * u; e.ty = rand(H * 0.12, H * 0.24); e.stay = rand(14, 20); e.ph = rand(0, TAU); e.x0 = e.x; }
    else { // Boss：同时只有一架；再来巨鲸卖单就给它回血
      const b = this.E.find((x) => x.kind === 'boss' && x.hp > 0);
      if (b) { b.hp = Math.min(b.max, b.hp + b.max * 0.5); b.stay = Math.max(b.stay - b.t, 0) + 25; b.t = 0; this.onWhale && this.onWhale('red', usd); return; }
      e.x = W / 2; e.y = -200 * u; e.ty = H * 0.24; e.stay = 35; e.ph = 0; e.x0 = e.x; this.warnT = 2.4; this.shake = 6;
      if (e.k3) { e.w = Math.min(W * 0.94, 410 * u); e.h = e.w * e.art.h / e.art.w; e.r = e.w * 0.45; e.y = -e.h * 0.6; e.ty = Math.max(H * 0.17, e.h * 0.5 + 64 * u); e.launchCd = 4.5; } // KIT/03 母舰
      this.onWhale && this.onWhale('red', usd);
    }
    this.E.push(e);
    if (kind === 'small') { this._s('E01', e.x, { vol: 0.8 }); this._s('E02', e.x, { vol: 0.8 }); } else if (kind === 'mid') this._s('E07', e.x); else if (kind === 'boss' && this.snd) this.snd.bossIn();
  }
  _wave() { // 空军总攻：V 字编队
    const { W, u } = this, cx = rand(W * 0.2, W * 0.8), dir = Math.random() < 0.5 ? -1 : 1;
    const seed = hash32('wave' + Math.random()); // 一个编队 = 同一款飞机
    for (let i = 0; i < 5; i++) { const off = i - 2, e = { kind: 'small', hp: 3, max: 3, t: 0, flash: 0, fireCd: rand(0.5, 1.5), x: cx + off * 46 * u, x0: cx + off * 46 * u, y: -40 * u - Math.abs(off) * 34 * u, path: 'form', vy: 150 * u, drift: dir * 30 * u, ph: 0, amp: 0 }; this._dress(e, seed); this.E.push(e); }
  }
  _aim(x, y, spd, n = 1, spread = 0.18, big = false) {
    if (this.EB.length > 320) return;
    const p = this.player, a0 = Math.atan2(p.y - y, p.x - x), dia = Math.random() < 0.45; // 瞄准弹一半是菱形弹（沿飞行方向），环形弹都是圆弹
    for (let i = 0; i < n; i++) { const a = a0 + (i - (n - 1) / 2) * spread; this.EB.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, big, dia }); }
  }
  _ringShot(x, y, n, spd, a0 = 0, big = false) { if (this.EB.length > 320) return; for (let i = 0; i < n; i++) { const a = a0 + i / n * TAU; this.EB.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, big }); } }
  _gunPos(e, i) { // 敌机炮口的屏幕坐标：优先用还活着的炮塔（沿炮管方向），否则用机身上的固定炮口
    if (e.k3) { const g = e.def.guns; return this._k3pt(e, g[i % g.length]); }
    const a = e.art, k = e.w / a.w, live = e.tur ? e.tur.filter((t) => t.hp > 0) : [];
    if (live.length) { const t = live[i % live.length], [x, y] = this._at(e, t.x, t.y), m = t.r * 2 * k; return [x + Math.cos(t.a) * m, y + Math.sin(t.a) * m]; }
    const g = a.guns && a.guns.length ? a.guns[i % a.guns.length] : [a.w / 2, a.h];
    return this._at(e, g[0], g[1]);
  }
  _at(e, gx, gy) { const a = e.art, k = e.w / a.w; return [e.x - (gx - a.w / 2) * k, e.y - (gy - a.h / 2) * k]; } // 贴图坐标 → 屏幕坐标（敌机旋转 180°）

  // ---------- 组件化敌机 ----------
  // 小飞机按「编队」换款：同一款连续来 5～12 架，然后换下一款
  _squadSeed() { if (!this.squad || this.squad.left <= 0) this.squad = { seed: hash32('sq' + Math.random()), left: (5 + Math.random() * 8) | 0 }; this.squad.left--; return this.squad.seed; }
  _design(kind, seed) {
    const key = kind + ':' + seed; let d = this.designs.get(key);
    if (!d) { const art = kind === 'boss' ? buildBoss(seed) : buildAircraft(kind, seed); art.tex = this.T(art.c); art.key = key; d = { art, last: 0, lo: !!(getKit() && getKit().lo) }; this.designs.set(key, d); }
    d.last = this.t; return d.art;
  }
  _dress(e, seed) {
    const K = KIND[e.kind], a = this._design(e.kind, seed), u = this.u;
    e.art = a; e.w = a.w * K.sc * u / (a.res || 1); if (e.kind === 'boss') e.w = Math.min(e.w, this.W * 0.94);
    e.r = Math.max(K.r * u * 0.6, a.r * e.w / a.w);
    e.tur = K.thp ? a.turrets.map((t) => ({ x: t.x, y: t.y, type: t.type, img: t.img, s: t.s, r: t.r, hp: K.thp, a: Math.PI / 2, cd: rand(0.4, 2), fl: 0 })) : null;
  }
  _kitTur(id, pal, s) { const key = 'kit:' + id + pal; let t = this.turTex.get(key); if (!t) { const c = kitCanvas(id, pal), pv = getKit().parts[id].anchors.pivot; t = { tex: this.T(c), ax: pv[0] / c.width, ay: pv[1] / c.height, s: 1 }; this.turTex.set(key, t); } return { ...t, s }; } // 手绘炮塔绕 pivot 转
  _turTex(type, pal, r) { const rr = Math.max(6, Math.round(r / 2) * 2), key = type + pal + rr; let t = this.turTex.get(key); if (!t) { const c = turretTex(type, pal, rr); t = { tex: this.T(c.c), ax: c.ax, ay: c.ay, s: r / rr }; this.turTex.set(key, t); } return t; }
  _gc() { // 不再出现的飞机款式：贴图释放掉，避免显存越积越多
    const used = new Set(this.E.map((e) => e.art && e.art.key));
    for (const [k, d] of this.designs) if (!used.has(k) && this.t - d.last > 8) { d.art.tex.destroy(true); this.designs.delete(k); }
  }

  // ---------- 无限地形 ----------
  _newTerrain() {
    for (const c of this.chunks.values()) if (c.tex) c.tex.destroy(true);
    this.chunks.clear(); this.G = []; this.emit = []; this.falls = []; this.gpt = []; this.gct = []; this.spent = [];
    if (this.g4t) { this.ter = new Ground4(this.G4K, this.W, this.u, this.worldSeed); return; } // KIT/04 像素画地表
    this.ter = new Terrain(this.worldSeed, this.W, this.u, Math.min(this.res, 1.5)); this.ter.setMood(this.siege);
  }
  _chunks(sync) { // 需要的块：屏幕覆盖的 + 上方预备一块；每帧最多新生成一块（约 4ms）
    const CH = this.ter.CH, i0 = Math.floor(this.scroll / CH), i1 = Math.floor((this.scroll + this.H) / CH) + 1;
    if (this.ter.g4) { // KIT/04：一段 = 一张地图（贴图常驻），这里只放这一段的地面敌人和烟囱
      for (let i = i0; i <= i1; i++) if (!this.chunks.has(i)) { const c = this.ter.spawns(i); this.chunks.set(i, { g4: true }); for (const s of c.spawns) { const G = GROUND[s.kind]; this.G.push({ x: s.x, d: s.d, kind: s.kind, hp: G.hp, a: Math.PI / 2 + rand(-1, 1), cd: rand(1, 4), fl: 0, burn: 0 }); } for (const e of c.emit) this.emit.push(e); }
      for (const i of [...this.chunks.keys()]) if ((i + 1) * CH < this.scroll - 20) this.chunks.delete(i);
      this.G = this.G.filter((g) => g.d > this.scroll - 60 * this.u); this.emit = this.emit.filter((e) => e.d > this.scroll - 60 * this.u); return;
    }
    for (let i = i0; i <= i1; i++) if (!this.chunks.has(i)) {
      const c = this.ter.chunk(i); c.tex = this.T(c.canvas); c.canvas = null; this.chunks.set(i, c);
      for (const s of c.spawns) { const G = GROUND[s.kind]; this.G.push({ x: s.x, d: s.d, kind: s.kind, hp: G.hp, a: Math.PI / 2 + rand(-1, 1), cd: rand(1, 4), fl: 0, burn: 0 }); }
      for (const e of c.emit) this.emit.push(e);
      if (!sync) break;
    }
    for (const [i, c] of this.chunks) if ((i + 1) * CH < this.scroll - 20) { c.tex.destroy(true); this.chunks.delete(i); }
    this.G = this.G.filter((g) => g.d > this.scroll - 60 * this.u); this.emit = this.emit.filter((e) => e.d > this.scroll - 60 * this.u);
  }
  _gy(d) { return this.H - (d - this.scroll); }
  _shipK(V) { return V.sc * SHIP_W * this.u / this.art.ship.w; }
  _shipAt(V, gx, gy) { const a = this.art.ship, k = this._shipK(V); return [V.x - (gx - a.w / 2) * k, V.y - (gy - a.h / 2) * k]; } // 战舰贴图坐标 → 屏幕（舰首朝下，旋转 180°）
  _shipGun(V, i) { const a = this.art.ship, g = a.guns[i % a.guns.length]; return this._shipAt(V, g[0], g[1]); } // 手绘战舰：从炮塔炮口打出 // 地面世界距离 → 屏幕 y
  _enemyShoot(usd) { // 每笔卖单：随机一架敌机开火（越大的单弹越多）
    const vis = this.E.filter((e) => e.y > 0 && e.y < this.H * 0.7 && e.hp > 0); if (!vis.length) return;
    const e = vis[(Math.random() * vis.length) | 0], n = clamp(1 + Math.floor(Math.log2(usd / this.th.small)), 1, 7);
    const [gx, gy] = this._gunPos(e, (Math.random() * 9) | 0); this._aim(gx, gy, rand(170, 230) * this.u, n, 0.16, usd >= this.th.heavy); this._s(e.kind === 'small' ? 'E04' : pick2(['E09-single', 'E09-twin']), gx);
  }
  _barrage() { const { W, u } = this; for (let i = 0; i < 7; i++) this._aim(W * (0.1 + i * 0.13), -10, 240 * u, 3, 0.12, true); this.shake = Math.max(this.shake, 8); }
  _missiles(n) {
    const p = this.player, a = this._pa(), k = this._pk();
    for (let i = 0; i < n; i++) { const g = a.pods[i % 2]; this.PB.push({ kind: 'mis', x: p.x + (g[0] - a.w / 2) * k, y: p.y + (g[1] - a.h / 2) * k, vx: (i % 2 ? 1 : -1) * rand(120, 260) * this.u, vy: rand(-80, 40) * this.u, dmg: 6, life: 3, delay: Math.floor(i / 2) * 0.08 }); }
    this.onCast && this.onCast('blue', 'shell', true); this._s('P04', p.x);
  }
  _laser(usd) { this._s('P07', this.player.x); this.beams.push({ t: 0, dur: 1.1, w: (22 + 16 * Math.min(1, usd / this.th.whale)) * this.u }); this.onCast && this.onCast('blue', 'heavy'); this.shake = Math.max(this.shake, 3); }
  _bomb(usd) {
    const p = this.player; this.rings.push({ x: p.x, y: p.y, r: 0, t: 0, hitIds: new Set() });
    this.flash = 0.8; this.flashCol = 0xffffff; this.shake = 14; this.EB.length = 0; this.EBM.length = 0;
    for (let i = 0; i < 30; i++) this._part(p.x, p.y, rand(-400, 400) * this.u, rand(-400, 400) * this.u, rand(0.5, 1), rand(18, 40), this.tx.white);
    this.onWhale && this.onWhale('blue', usd); this._s('P10-drop', p.x); this._s('P10-core', p.x, { delay: 0.35 }); this._s('P10-wave', p.x, { delay: 0.95 });
  }
  _pk() { return 200 * this.u / this.art.player.w; } // 旗舰贴图 → 屏幕缩放

  // ---------- KIT/04 地表：像素画地图、₿ 雕像、旧战场舰骸、坠落残片、实际击毁的母舰残骸 ----------
  _useG4(K) {
    if (this.g4t || !this.T) return; const T = this.T, near = (t) => { t.source.scaleMode = 'nearest'; return t; }; // 像素画：放大时保持锐利
    // 地表素材分批到：用到哪张才建贴图，还没下载到的先跳过（开头两段地图和海陆遮罩一定先到）
    this.g4t = new Proxy({}, { get: (o, k) => o[k] || (K.img[k] && !K.data.sprites[k].frames ? (o[k] = near(T(K.img[k]))) : undefined) });
    this.g4f = new Proxy({}, { get: (o, k) => o[k] || (K.frames[k] ? (o[k] = K.frames[k].map((c) => near(T(c)))) : undefined) });
    this.G4K = K;
    try { const s = JSON.parse(localStorage.getItem('cw-air-wrecks') || '[]'); if (Array.isArray(s)) this.wreckLog = s.filter((v) => v && K.data.families[v.family] && [v.x, v.s, v.w, v.rot].every(Number.isFinite)).slice(-64); } catch (e) { /* 本机存储不可用就只记本次 */ }
    if (this.W) this._newTerrain();
  }
  _g4spr(pool, id, x, y, w, rot, alpha, tint, frame) { const tex = frame != null ? (this.g4f[id] || [])[frame] : this.g4t[id]; if (!tex) return 0; const h = w * tex.height / tex.width, o = pool.get(tex); o.position.set(Math.round(x), Math.round(y)); o.width = w; o.height = h; o.rotation = rot || 0; o.alpha = alpha; o.tint = tint; return h; }
  _g4fall(o = {}) { // 一块翻滚坠落的残片：落地扬尘、留下碎片；落海溅水花后沉没
    if (!this.g4t || !this.ter || !this.ter.g4 || this.falls.length > 14) return; const kk = this.W / 480, r = Math.random, D = this.G4K.data;
    const art = o.art || pick2(D.fallSprites), z = o.z ?? (86 + 74 * r()) * kk, x = o.x ?? this.W * (0.14 + 0.72 * r()), y = o.y ?? this.H * (0.09 + 0.39 * r());
    this.falls.push({ art, x, d: this.scroll + this.H - (y + z * 0.56), z, z0: z, age: 0, dur: o.dur ?? 1.25 + 0.95 * r(), vx: o.vx ?? (r() - 0.5) * 67 * kk, vs: (8 + r() * 14) * kk, spin: (r() < 0.5 ? -1 : 1) * (1.9 + r() * 2.8), ang: r() * TAU, w: o.w ?? this.W * (0.082 + 0.035 * r()), smoke: 0 });
  }
  _g4kill(e) { // 击落 → 掉残片（舰载机掉自己舰型的颜色，其它飞机随机）
    if (!this.G4K) return; const D = this.G4K.data, kk = this.W / 480;
    if (e.kind === 'escort') { const f = D.families[e.k3.split('-')[0]]; this._g4fall({ art: f ? f.fragment : 'fall-tail', x: e.x, y: e.y, w: e.w * 0.86, z: 68 * kk }); return; }
    if (e.kind === 'boss') { for (const s of [-1, 1]) this._g4fall({ art: e.k3 ? D.families[e.k3].fragment : null, x: e.x + s * e.w * 0.14, y: e.y, vx: s * 50 * kk, w: this.W * 0.065 }); if (e.k3) this._g4wreck(e.k3, e.x, e.y, e.w * 0.53, 0.95); return; }
    const n = e.kind === 'small' ? (Math.random() < 0.6 ? 1 : 0) : e.kind === 'mid' ? 1 : 2;
    for (let i = 0; i < n; i++) this._g4fall({ art: pick2(['fall-red', 'fall-tail', 'fall-rib']), x: e.x + rand(-0.2, 0.2) * e.w, y: e.y, w: Math.min(e.w * 0.6, this.W * 0.1), z: 68 * kk });
  }
  _g4wreck(family, x, y, w, delay) { // 母舰坠毁 → 原地留下重残骸（按航线坐标记在本机，绕一圈回来还在）
    if (!this.ter || !this.ter.g4) return; const T = this.ter, d = this.scroll + this.H - y;
    this.delay.push({ t: delay, fn: () => {
      const rec = { family, x: clamp(x / this.W, 0, 1), s: ((d % T.cycle) + T.cycle) % T.cycle / T.cycle, w: clamp(w / this.W, 0.3, 0.63), rot: rand(-0.11, 0.11) };
      this.wreckLog.push(rec); if (this.wreckLog.length > 64) this.wreckLog.shift();
      try { localStorage.setItem('cw-air-wrecks', JSON.stringify(this.wreckLog)); } catch (e) { /* 忽略 */ }
      this.gct.push({ x: rec.x * this.W, d, med: T.surface(rec.x * this.W, d), age: 0, life: 0.86, w: rec.w * this.W * 0.53 });
    } });
  }
  _g4step(dt) {
    if (!this.g4t || !this.ter || !this.ter.g4) return;
    if ((this.g4amb = (this.g4amb ?? 2) - dt) <= 0) { this.g4amb = rand(2.5, 5.5); this._g4fall(); } // 背景里不时有残骸坠落
    for (const f of this.falls) {
      f.age += dt; f.x += f.vx * dt; f.d += f.vs * dt; f.ang += f.spin * dt; const k = clamp(f.age / f.dur, 0, 1); f.z = f.z0 * (1 - k * k);
      if ((f.smoke -= dt) <= 0 && k < 1) { f.smoke = 0.075; this.gpt.push({ x: f.x, d: f.d + f.z * 0.56, age: 0, life: 0.53 + Math.random() * 0.27, w: f.w * 0.29, rot: rand(0, TAU) }); }
      if (k >= 1) { const med = this.ter.surface(f.x, f.d); this.gct.push({ x: f.x, d: f.d, med, age: 0, life: med === 'sea' ? 0.89 : 0.75, w: f.w * 1.22 }); if (med === 'land') this.spent.push({ id: f.art, x: f.x, d: f.d, rot: f.ang, w: f.w * 0.49 }); this._s('E17', f.x, { vol: 0.3 }); }
    }
    this.falls = this.falls.filter((f) => f.age < f.dur);
    for (const v of this.gpt) v.age += dt; for (const v of this.gct) v.age += dt;
    this.gpt = this.gpt.filter((v) => v.age < v.life); this.gct = this.gct.filter((v) => v.age < v.life);
    this.spent = this.spent.filter((v) => v.d > this.scroll - 45).slice(-40);
  }
  _g4site(s, y, seaT) { // 地图布景 / 实际残骸：落在海上半沉 + 泡沫，陆上加撞痕、投影和地面碎屑
    const pl = this.pl.g4, T = this.ter, sea = T.surface(s.x, s.d) === 'sea'; let id = s.id;
    if (s.kind === 'monument' && sea) id = 'relic-tide'; else if (s.kind === 'monument' && id === 'relic-tide') id = 'relic-dune';
    const tex = this.g4t[id]; if (!tex) return; const h = s.width * tex.height / tex.width;
    if (!sea) { if (s.kind === 'wreck') this._g4spr(pl, 'gouge', s.x - s.width * 0.05, y + h * 0.18, s.width * 1.13, s.rot - 0.1, 0.7, seaT); this._g4spr(pl, 'shadow', s.x + 2, y + h * 0.34, s.width * 0.84, 0, 0.46, 0xffffff); }
    this._g4spr(pl, id, s.x, y, s.width, s.rot, sea ? (s.kind === 'wreck' ? 0.66 : 0.88) : 0.93, seaT);
    if (sea) this._g4spr(pl, 'foam', s.x, y + h * 0.29, s.width * 0.88, 0, 0.36 + 0.1 * Math.sin(this.t * 2 + s.x), seaT);
    else if (s.kind === 'wreck') this._g4spr(pl, T.sec(T.idx(s.d)).cover, s.x, y + h * 0.35, s.width * 0.71, 0, 0.85, seaT);
  }
  _g4draw(seaT, planeT) { // 地面层（地图 + 布景 + 残骸 + 坠落物投影）和低空层（坠落物、烟迹、水花 / 尘爆）
    const T = this.ter, { W, H, pl } = this, S = T.span, kk = W / 480;
    for (const [i] of this.chunks) { const mt = this.g4t[T.sec(i).map]; if (!mt) continue; const o = pl.ground.get(mt); o.anchor.set(0); o.position.set(0, Math.round(this._gy((i + 1) * S)) - 0.5); o.width = W; o.height = S + 1; o.tint = seaT; }
    const vis = []; for (const [i] of this.chunks) for (const s of T.sites(i)) vis.push(s);
    for (const r of this.wreckLog) { const d0 = r.s * T.cycle, d = d0 + T.cycle * Math.round((this.scroll + H / 2 - d0) / T.cycle); vis.push({ kind: 'wreck', id: 'wreck-' + r.family, x: r.x * W, d, width: r.w * W, rot: r.rot }); }
    vis.map((s) => [s, this._gy(s.d)]).filter(([s, y]) => y > -s.width && y < H + s.width).sort((a, b) => a[1] - b[1]).forEach(([s, y]) => this._g4site(s, y, seaT));
    for (const p of this.spent) this._g4spr(pl.g4, p.id, p.x, this._gy(p.d), p.w, p.rot, 0.68, seaT);
    for (const f of this.falls) { const y = this._gy(f.d); this._g4spr(pl.g4, 'shadow', f.x + f.z * 0.18, y + f.z * 0.1, f.w * (0.45 + 0.22 * f.z / f.z0), 0, 0.22 + 0.23 * (1 - f.z / f.z0), 0xffffff); }
    for (const p of this.gpt) { const k = p.age / p.life, y = this._gy(p.d) - k * 12 * kk; this._g4spr(pl.g4air, 'smoke', p.x, y, p.w * (0.64 + 1.7 * k), p.rot, 0.64 * (1 - k), planeT); if (k < 0.25) this._g4spr(pl.g4air, 'spark', p.x, this._gy(p.d), p.w * 0.68, 0, 1 - k * 4, 0xffffff); }
    for (const f of this.falls) this._g4spr(pl.g4air, f.art, f.x, this._gy(f.d) - f.z * 0.56, f.w * (0.46 + 0.65 * f.z / f.z0), f.ang, 1, planeT);
    for (const e of this.gct) { const t = e.age / e.life; this._g4spr(pl.g4air, e.med === 'sea' ? 'splash' : 'dust', e.x, this._gy(e.d), e.w * (0.63 + 0.52 * t), 0, Math.min(1, (1 - t) * 4), planeT, Math.min(3, Math.floor(t * 4))); }
  }

  // ---------- KIT/03：卖方四艘母舰（Boss）+ 舰载机、买方「侧风」截击机 ----------
  // 武器行为、挂点、战损阈值都读 assets/air/k3/combat.json；长度、速度是素材包 480 宽逻辑画布的像素，乘 u 换成本画面。
  // 母舰：巨鲸卖单出场（地貌决定是哪艘：海上潮鲸、工业区铁幕、夜里夜镰、其余白垒），三种主炮轮换、定时从机库放舰载机，血量和舰龄推进四档战损。
  // 侧风：母舰在场时两架从下方飞来截击，平时双翼穿针；主动买单 → 小单回旋月刃、中单追踪导弹、大单贯穿离子束。
  _useKit3(K) {
    if (this.k3 || !this.T) return; const T = this.T, D = K.data;
    this.k3t = {}; for (const k of Object.keys(D.sprites)) if (K.img[k] && !D.sprites[k].frames) this.k3t[k] = T(K.img[k]);
    this.k3f = {}; for (const [k, fr] of Object.entries(K.frames)) this.k3f[k] = fr.map((c) => T(c));
    this.k3 = K;
    for (const t of SHIPS3) K.ship(t).then(() => this._k3ship(t)).catch((e) => { this.k3fail = true; console.warn('KIT/03 母舰加载失败', t, e); }); // 卖墙一开场就要用，马上加载
  }
  _k3ship(t) { for (const f of this.k3.data.units[t].frames) if (!this.k3t[f] && this.k3.img[f]) this.k3t[f] = this.T(this.k3.img[f]); }
  _bossType() {
    const K = this.k3; if (!K) return null;
    const ok = SHIPS3.filter((t) => K.data.units[t].frames.every((f) => this.k3t[f])); if (!ok.length) return null;
    const ty = this.ter && this.ter.seg ? this.ter.seg(this.scroll + this.H * 0.5).type : '';
    let want = this._night() > 0.55 ? 'scythe' : /sea|island|coast|port/.test(ty) ? 'whale' : /factory|oil/.test(ty) ? 'iron' : 'ivory';
    if (want === this._lastBoss && Math.random() < 0.5) want = pick2(SHIPS3.filter((t) => t !== want)); // 同一艘不总是连着来
    if (!ok.includes(want)) want = pick2(ok);
    return (this._lastBoss = want);
  }
  _k3unit(e, type) { const def = this.k3.data.units[type], tex = this.k3t[def.frames[0]]; e.k3 = type; e.def = def; e.art = { tex, w: tex.width, h: tex.height }; e.stage = 0; e.tur = null; return e; }
  _k3pt(e, p) { return [e.x + (p[0] - 0.5) * e.w, e.y + (p[1] - 0.5) * e.h]; } // 0–1 挂点 → 屏幕
  _k3in(e, x, y) { const m = this.k3.masks[e.k3]; if (!m) return Math.abs(e.x - x) < e.r && Math.abs(e.y - y) < e.r * 0.9; const px = (x - e.x) / e.w + 0.5, py = (y - e.y) / e.h + 0.5; return px >= 0 && px < 1 && py >= 0 && py < 1 && m.a[Math.floor(py * m.h) * m.w + Math.floor(px * m.w)] > 72; }
  _hitT(e, x, y) { return e.k3 ? this._k3in(e, x, y) : Math.abs(e.x - x) < e.r && Math.abs(e.y - y) < e.r * 0.9; }
  _k3anim(id, x, y, size) { const F = this.k3f && this.k3f[id]; if (!F || this.AN.length > 56) return; this.AN.push({ x, y, t: 0, F, fps: this.k3.data.sprites[id].fps || 15, size, rot: rand(-0.4, 0.4), flip: Math.random() < 0.5 }); }
  _k3flash(id, x, y, w) { const t = this.k3t && this.k3t[id]; if (t) this._part(x, y, 0, 0, 0.11, w * 64 / t.width, t, 0); }
  _k3fire(e, id, friendly) { // 一次调用完成连发、扇面、瞄准、环绕；弹体自己处理追踪、弯轨、分裂、滞留雷，光束跟着炮口走
    const a = this.k3.data.attacks[id], def = e.def, u = this.u;
    const volley = () => {
      if (friendly ? e.leave : (e.hp <= 0 || e.gone || (e.st && e.st !== 'up'))) return;
      const g = def.guns, pts = a.mount === 'all' ? g : a.mount === 'center' ? [def.emitter || g[g.length >> 1]] : [g[(e.gi = (e.gi || 0) + 1) % g.length]];
      for (const m of pts) {
        const [x, y] = friendly ? this._swPt(e, m) : this._k3pt(e, m); if (!friendly && (x < -8 || x > this.W + 8 || y < -8)) continue; // 炮位在画面外（大母舰伸出屏幕的部分）不开火
        const tg = friendly ? this._swTarget(x, y) : this.player;
        let ang = a.aim && tg ? Math.atan2(tg.x - x, y - tg.y) : friendly ? 0 : Math.PI; // 角度 0 = 向上，π = 向下
        if (a.mode === 'orbit') ang += this.t * 1.55;
        for (let i = 0; i < a.n; i++) this._k3shot(e, id, x, y, ang + (a.mode === 'orbit' ? i * TAU / a.n : (i - (a.n - 1) / 2) * (a.gap || 0)), friendly, m);
        this._k3flash(a.flash || 'muzzle', x, y, (a.mode === 'beam' ? 29 : 15) * u * 1.3);
      }
    };
    volley(); for (let i = 1; i < (a.burst || 1); i++) this.delay.push({ t: i * (a.interval || 0.15), fn: volley });
  }
  _k3shot(e, id, x, y, ang, friendly, mount) {
    const a = this.k3.data.attacks[id], s = { k3: a, x, y, ang, age: 0, vx: 0, vy: 0, tex: this.k3t[a.sprite], owner: e };
    if (a.mode === 'beam') { s.mount = mount; (friendly ? this.PBM : this.EBM).push(s); return; }
    if (friendly) { s.kind = 'k3'; s.dmg = a.damage * 0.25; s.pierce = !!a.pierce; s.hit = a.pierce ? new Set() : null; this.PB.push(s); } // 伤害按本作血量换算（素材包母舰 720 血，本作 Boss 420）
    else if (this.EB.length < 320) this.EB.push(s);
  }
  _k3step(s, dt, friendly) { // 返回 true = 寿命到了或已分裂
    const a = s.k3, u = this.u; s.age += dt; if (s.age >= a.life) return true;
    if (a.child && s.age >= a.splitAt) { for (let i = 0; i < a.children; i++) this._k3shot(s.owner, a.child, s.x, s.y, s.ang + i * TAU / a.children, friendly); this._k3flash('launch', s.x, s.y, 24 * u); return true; }
    if (a.mode === 'homing') { const t = friendly ? this._swTarget(s.x, s.y) : this.player; if (t) { const want = Math.atan2(t.x - s.x, s.y - t.y); s.ang += clamp(Math.atan2(Math.sin(want - s.ang), Math.cos(want - s.ang)), -a.turn * dt, a.turn * dt); } }
    else if (a.mode === 'curve' || a.mode === 'orbit') s.ang += (a.turn || 0) * dt;
    const sp = (a.mode === 'mine' && s.age > 0.45 ? 8 : a.speed) * u; s.vx = Math.sin(s.ang) * sp; s.vy = -Math.cos(s.ang) * sp; return false;
  }
  _k3beams(dt) { // 光束：每 0.14 秒沿线采样一次
    const u = this.u, p = this.player;
    for (const L of [this.EBM, this.PBM]) for (const s of L) {
      const a = s.k3, fr = L === this.PBM; s.age += dt;
      if (s.age >= a.life || (fr ? s.owner.leave : s.owner.hp <= 0 || s.owner.gone || (s.owner.st && s.owner.st !== 'up'))) { s.dead = true; continue; }
      [s.x, s.y] = fr ? this._swPt(s.owner, s.mount) : this._k3pt(s.owner, s.mount);
      if (s.age < (s.next || 0)) continue; s.next = s.age + 0.14;
      const len = a.length * u, dx = Math.sin(s.ang), dy = -Math.cos(s.ang);
      if (!fr) { const t = (p.x - s.x) * dx + (p.y - s.y) * dy; if (t > 0 && t < len && Math.abs((p.x - s.x) * dy - (p.y - s.y) * dx) < 60 * u + a.w * u / 2) { p.hit = 1; this.shieldA = 1; this._s('P11', p.x, { vol: 0.6 }); this._k3anim('impact', p.x + rand(-20, 20) * u, p.y - 50 * u, 30 * u); } continue; } // 熔炉热束扫到旗舰：打在护盾上
      for (const e of this.E) if (e.hp > 0 && !e.ghost) for (let d = 0; d <= len; d += 6 * u) { const x = s.x + dx * d, y = s.y + dy * d; if (this._hitT(e, x, y)) { e.hp -= a.damage * 0.25; e.flash = 1; this._k3anim(a.impact || 'impact', x, y, 34 * u); break; } }
    }
    this.EBM = this.EBM.filter((s) => !s.dead); this.PBM = this.PBM.filter((s) => !s.dead);
  }
  _k3boss(e, dt) { // 战损（血量和舰龄取较重的一档）、起烟冒火、定时放舰载机
    const d = e.def.damage, f = e.hp / e.max, st = Math.max(e.stage, d.hpFractions.filter((v) => f <= v).length, d.seconds.filter((v) => e.t >= v).length);
    if (st > e.stage) { e.stage = st; const [x, y] = this._k3pt(e, e.def.zones[(st - 1) % e.def.zones.length]); this._explode(x, y, 1.2, true); this._s('E18', x); }
    if (e.stage > 0 && (e.smokeT = (e.smokeT || 0) - dt) <= 0) {
      const n = Math.min(e.stage, e.def.zones.length), [x, y] = this._k3pt(e, e.def.zones[(e.plume = (e.plume || 0) + 1) % n]); e.smokeT = [0, 0.52, 0.32, 0.18][e.stage];
      this._part(x, y, 4 * this.u, -19 * this.u, 1.4, (12 + e.stage * 4) * this.u * 1.6, this.tx.smoke, 1.4, true);
      if (e.stage >= 2) this._k3anim('impact', x, y, (10 + e.stage * 3) * this.u * 1.5);
    }
    if ((e.launchCd -= dt) <= 0 && e.y > 0 && e.t < e.stay) { e.launchCd = rand(7, 10) / (0.6 + this.activity.red * 0.6); this._k3launch(e, 2); }
  }
  _k3launch(c, n) { // 两个机库、两种舰载机依次轮换，同批相隔 0.28 秒
    const D = this.k3.data, def = c.def;
    for (let i = 0; i < n; i++) this.delay.push({ t: i * 0.28, fn: () => {
      if (c.hp <= 0 || c.gone || this.E.length > 60) return;
      const idx = c.li = (c.li || 0) + 1, slot = idx % def.hangars.length, [x, y] = this._k3pt(c, def.hangars[slot]), type = def.escorts[idx % def.escorts.length], hp = D.units[type].hp > 18 ? 5 : 3;
      const e = this._k3unit({ kind: 'escort', hp, max: hp, t: 0, flash: 0, x, y, rot: 0, fireCd: 1.15, sortie: { lane: slot % 2 ? 0.69 : 0.31, i: idx } }, type);
      e.w = D.units[type].width * this.u * 1.25; e.h = e.w * e.art.h / e.art.w; e.r = e.w * 0.45; e.ghost = true;
      this.E.push(e); this._k3flash('launch', x, y, 34 * this.u); this._s('E07', x, { vol: 0.6 });
    } });
  }
  _k3sink(e) { // 母舰击毁：舰上各处依次殉爆 → 中心大爆炸、碎片、冲击环；重损帧残骸淡出
    const u = this.u, F = this.k3f.blast, [cx, cy] = this._k3pt(e, e.def.emitter);
    this.wrecks.push({ tex: this.k3t[e.def.frames[3]], x: e.x, y: e.y, k: e.w / e.art.w, rot: e.rot, t: 0, life: 0.9 });
    e.def.zones.forEach((z, i) => this.delay.push({ t: i * 0.105, fn: () => { const [x, y] = this._k3pt(e, z); this.AN.push({ x, y, t: 0, F, fps: 14.5, size: e.w * 0.33, rot: rand(-0.3, 0.3), flip: Math.random() < 0.5 }); if (this.snd) this.snd.explode(x / this.W, 1.3); this._deb(x, y, 3, 1.5); } }));
    this.delay.push({ t: 0.58, fn: () => { this.AN.push({ x: cx, y: cy, t: 0, F, fps: 11.8, size: e.w * 0.81, rot: 0, flip: false }); this._deb(cx, cy, 12, 3); this.rings.push({ x: cx, y: cy, r: 0, t: 0, fx: true, max: 0.5, sp: 700 * u }); this.shake = Math.max(this.shake, 14); } });
  }
  _k3ready(t) { return !!this.k3 && this.k3.data.units[t].frames.every((f) => this.k3t[f]); }
  _wallType(V) { const used = new Set([...this.WV.values()].filter((o) => o !== V && o.k3 && o.st === 'up').map((o) => o.k3)), h = hash32(String(V.id)); for (let i = 0; i < 4; i++) { const t = SHIPS3[(h + i) % 4]; if (!used.has(t)) return t; } return SHIPS3[h % 4]; }
  _wallDim(V) { if (V.k3) { const t = this.k3t[V.def.frames[0]]; V.w = this.W * WALL3_SPAN * V.sc * (V.dk || 1); V.h = V.w * t.height / t.width; } else { V.w = SHIP_W * this.u * V.sc; V.h = SHIP_HH * 2 * this.u * V.sc; } V.r = V.w * 0.4; }
  _wallHit(V, x, y) { return V.k3 ? this._k3in(V, x, y) : Math.abs(V.x - x) < V.w * 0.4 && Math.abs(V.y - y) < V.h / 2; }
  _k3wallSink(V) { // 卖墙被吃掉：母舰各伤损处依次爆炸 → 中心大爆炸（舰体换重损帧、渐隐）
    const u = this.u, F = this.k3f.blast, def = V.def;
    def.zones.forEach((z, i) => this.delay.push({ t: i * 0.13, fn: () => { const [x, y] = this._k3pt(V, z); this.AN.push({ x, y, t: 0, F, fps: 14.5, size: V.w * 0.4, rot: rand(-0.3, 0.3), flip: Math.random() < 0.5 }); if (this.snd) this.snd.explode(x / this.W, 1.3); this._deb(x, y, 3, 1.5); } }));
    this.delay.push({ t: 0.75, fn: () => { const [x, y] = this._k3pt(V, def.emitter); this.AN.push({ x, y, t: 0, F, fps: 11.8, size: V.w * 0.95, rot: 0, flip: false }); if (this.snd) this.snd.explode(x / this.W, 3); this._deb(x, y, 10, 3); this.rings.push({ x, y, r: 0, t: 0, fx: true, max: 0.5, sp: 520 * u }); this.shake = Math.max(this.shake, 12); this.onBoom && this.onBoom('red', 5); } });
  }
  // 侧风：三层（左浮翼 / 机身 / 右浮翼）同画布对齐，侧移时两翼错开、平时随推力轻微开合
  _swSize() { const t = this.k3t.sidewind, w = 72 * this.u; return [w, w * t.height / t.width]; }
  _swPt(w, p) { const [sw, sh] = this._swSize(); return [w.x + (p[0] - 0.5) * sw, w.y + (p[1] - 0.5) * sh]; }
  _swTarget(x, y) { let best = null, bd = 1e18; for (const e of this.E) if (e.hp > 0 && !e.ghost && e.y > -20) { const d = (e.x - x) ** 2 + (e.y - y) ** 2; if (d < bd) { bd = d; best = e; } } return best; }
  _updSW(dt) {
    if (!this.k3t || !this.k3t.sidewind) return; const { u, W, H } = this, p = this.player;
    const boss = this.E.find((e) => e.kind === 'boss' && e.k3 && e.hp > 0 && e.y > 0 && e.t < e.stay);
    if (boss && !this.sw.length) { for (const s of [-1, 1]) this.sw.push({ side: s, x: p.x + s * 120 * u, y: H + 60 * u, vx: 0, bank: 0, t: 0, fireCd: 1, def: this.k3.data.units.sidewind, leave: false }); this._s('P13', p.x); }
    for (const w of this.sw) {
      w.t += dt; if (!boss) w.leave = true;
      const tx = w.leave ? w.x + w.side * 200 * u : clamp(p.x + w.side * W * 0.27 + Math.sin(this.t * 0.9 + w.side) * 40 * u, 40 * u, W - 40 * u);
      const ty = w.leave ? H + 120 * u : Math.max(boss.y + boss.h * 0.5 + 90 * u, p.y - 130 * u + Math.sin(this.t * 1.3 + w.side * 2) * 18 * u);
      const ox = w.x; w.x += (tx - w.x) * Math.min(1, dt * 1.8); w.y += (ty - w.y) * Math.min(1, dt * 1.6);
      w.vx = (w.x - ox) / Math.max(dt, 1e-3); w.bank += (clamp(w.vx / (140 * u), -1, 1) - w.bank) * Math.min(1, dt * 5);
      if (!w.leave && w.y < H && (w.fireCd -= dt) <= 0) { w.fireCd = rand(0.8, 1.1) / (0.6 + Math.min(1.2, this.activity.blue)); this._k3fire(w, 'c-needle', true); this._s('P01', w.x, { vol: 0.5 }); }
    }
    this.sw = this.sw.filter((w) => !(w.leave && w.y > H + 80 * u));
  }
  _drawSW(shadow, planeT) {
    if (!this.sw.length) return; const { u, pl } = this, T = this.k3t, [sw, sh] = this._swSize(), k = sw / T.sidewind.width;
    for (const w of this.sw) {
      const b = w.bank, spr = (1.5 + 1.5 * Math.sin(this.t * 2.2 + w.side)) * u; shadow(T.sidewind, w.x, w.y, sw, 0, 0.7);
      for (const th of w.def.thrusters) { const [x, y] = this._swPt(w, th), len = sh * (0.34 + 0.055 * Math.sin(this.t * 30 + w.side)), f = pl.swFx.get(T.needle); f.position.set(x, y + len * 0.46); f.width = sw * 0.14; f.height = len; f.rotation = Math.PI; f.alpha = 0.8; }
      for (const [id, dx, dy] of [['sidewind-left', -spr + b * 3 * u, b * 2.5 * u], ['sidewind-right', spr + b * 3 * u, -b * 2.5 * u], ['sidewind-core', 0, 0]]) { const o = pl.sw.get(T[id]); o.position.set(w.x + dx, w.y + dy); o.scale.set(k * (id === 'sidewind-core' ? 1 - Math.abs(b) * 0.08 : 1), k); o.tint = planeT; }
    }
  }

  // ---------- 粒子 ----------
  _part(x, y, vx, vy, life, size, tex, grow = 0.6, smoke = false, vr = 0) {
    const Q = QL[this.q || 0]; if (this.FX.length + this.SM.length > Q.cap || (Q.k < 1 && Math.random() > Q.k)) return; // 低画质档：少生成粒子
    if (tex === this.tx.smoke && this.tx.smokeK) tex = this.tx.smokeK[(Math.random() * 3) | 0]; // 手绘烟团 3 款随机
    (smoke ? this.SM : this.FX).push({ x, y, vx, vy, life, max: life, size, tex, grow, rot: rand(0, TAU), vr });
  }
  _deb(x, y, n, power) { // 爆炸飞出的金属碎片（KIT/02 X3，8 块随机）
    if (!this.tx.deb || this.DB.length > 140) return; const u = this.u;
    for (let i = 0; i < n; i++) { const a = rand(0, TAU), sp = rand(60, 200) * u * Math.sqrt(power); this.DB.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.6, 1.1), max: 1, rot: rand(0, TAU), vr: rand(-9, 9), tex: this.tx.deb[(Math.random() * 8) | 0], size: rand(9, 16) * u * Math.min(2, 0.6 + power * 0.4) }); }
  }
  _explode(x, y, power = 1, quiet = false) {
    const u = this.u, tx = this.tx; if (!quiet && this.snd) this.snd.explode(x / this.W, power);
    if (this.boomF) { // 手绘爆炸序列：小 / 中用 X1（10 帧 15fps），Boss、战舰沉没用 X2（12 帧 12fps）；再配几颗火星、碎片和烟
      const big = power >= 3, F = big ? this.boomF.X2 : this.boomF.X1;
      if (this.AN.length < 60) this.AN.push({ x, y, t: 0, F, fps: (big ? 12 : 15) * rand(0.9, 1.15), size: (big ? 75 : 85) * power * u, rot: big ? 0 : rand(-0.5, 0.5), flip: Math.random() < 0.5 });
      this._part(x, y, 0, 0, 0.12, 50 * power * u, tx.white, 1.2);
      for (let i = 0; i < 2 + power * 2; i++) { const a = rand(0, TAU), s = rand(60, 200) * power * u; this._part(x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.25, 0.5), rand(8, 14) * u, tx.fire, -0.6); }
      if (power >= 0.7) this._deb(x, y, Math.round(2 + power * 2), power);
      for (let i = 0; i < 1 + power; i++) this._part(x + rand(-14, 14) * power * u, y + rand(-14, 14) * power * u, rand(-20, 20) * u, rand(10, 40) * u, rand(1.2, 2.2), rand(22, 34) * power * u, tx.smoke, 0.8, true, rand(-0.6, 0.6));
      if (power >= 1.4) this.rings.push({ x, y, r: 0, t: 0, fx: true, max: 0.45, sp: 260 * power * u });
      if (power >= 2) this.shake = Math.max(this.shake, power * 2.5);
      return;
    }
    this._part(x, y, 0, 0, 0.22, 60 * power * u, tx.white, 1.5);
    for (let i = 0; i < 6 + power * 5; i++) { const a = rand(0, TAU), s = rand(20, 120) * power * u; this._part(x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.35, 0.8), rand(18, 34) * power * u, tx.fire, -0.4); }
    for (let i = 0; i < 2 + power * 2; i++) this._part(x + rand(-12, 12) * power * u, y + rand(-12, 12) * power * u, rand(-20, 20) * u, rand(10, 40) * u, rand(1, 2), rand(24, 40) * power * u, tx.smoke, 0.8, true);
    if (power >= 1.4) this._part(x, y, 0, 0, 0.45, 40 * power * u, tx.ring, 3.2);
    if (power >= 2) this.shake = Math.max(this.shake, power * 2.5);
  }

  // ---------- 每帧 ----------
  _frame(now) {
    if (!this.ready) return;
    const dt = Math.min(0.05, ((now - (this._last || now)) / 1000) || 0); this._last = now;
    if (document.hidden || !this.onScreen || !this.W) { this._qw = null; return; }
    this.update(dt); this.render(); this._qTick(now);
  }
  _qTick(now) { // 每 2.5 秒量一次帧率：连续两次 < 45 帧降一档；降档后帧率没起色 = 系统限帧（如 iPhone 省电模式锁 30 帧），退回并停止调节
    if (this.qLock) return; const w = this._qw;
    if (!w || now - w.last > 250) { this._qw = { t0: now, last: now, n: 0 }; return; } // 切后台 / 卡顿一下：重新计
    w.last = now; w.n++; if (now - w.t0 < 2500) return;
    const fps = w.n * 1000 / (now - w.t0); this._qw = { t0: now, last: now, n: 0 }; this.fpsNow = fps;
    if (this._qProbe) { const pr = this._qProbe; this._qProbe = null; if (fps < pr.fps * 1.12 + 1) { this._setQ(pr.q); this.qLock = true; return; } }
    if (fps >= 45) { this._qBad = 0; return; }
    if ((this._qBad = (this._qBad || 0) + 1) >= 2 && this.q < QL.length - 1) { this._qBad = 0; this._qProbe = { fps, q: this.q }; this._setQ(this.q + 1); }
  }
  _setQ(q) {
    this.q = q; this.res = Math.min(window.devicePixelRatio || 1, QL[q].res); this.R.resize(this.W, this.H, this.res);
    try { localStorage.setItem('cw-air-q', String(q)); } catch (e) { /* 无本地存储 */ }
    try { performance.mark('air-q' + q); } catch (e) { /* 计时标记 */ }
  }
  update(dt) {
    const { W, H, u, th } = this, p = this.player; this.t += dt; this.rt = this.t;
    this.front += (this.frontTarget - this.front) * Math.min(1, dt * 1.5);
    for (const k of Object.keys(this.wxv)) this.wxv[k] += ((this.wxT[k] || 0) - this.wxv[k]) * Math.min(1, dt * 0.6);
    for (const d of this.delay) d.t -= dt; for (const d of this.delay.filter((x) => x.t <= 0)) d.fn(); this.delay = this.delay.filter((x) => x.t > 0);
    if (this.cele && (this.cele.t += dt) > 3) this.cele = null;
    const act = this.activity, spd = (42 + 46 * Math.min(2, act.blue + act.red)) * u * (this.surge ? 1.4 : 1);
    this.scroll += spd * dt;
    // 地面：按块生成 / 回收；烟囱冒烟、油井火炬
    this._chunks(this.chunks.size === 0);
    if ((this.gcCd = (this.gcCd ?? 5) - dt) <= 0) { this.gcCd = 5; this._gc(); }
    for (const em of this.emit) { const y = this._gy(em.d); if (y < -20 || y > H + 20) continue;
      if (em.kind === 'smoke' && Math.random() < dt * 3) this._part(em.x, y, rand(4, 14) * u, spd * 0.35, rand(1.6, 2.6), rand(8, 14) * u, this.tx.smoke, 1.8, true);
      else if (em.kind === 'fire' && Math.random() < dt * 14) this._part(em.x + rand(-2, 2) * u, y, rand(-6, 6) * u, spd * 0.85, rand(0.25, 0.45), rand(8, 14) * u, this.tx.fire, -0.3); }
    // 地面目标：炮塔转向旗舰、按近 10 秒主动卖出强度开火；被打掉后冒烟
    for (const g of this.G) {
      const y = this._gy(g.d); g.fl = Math.max(0, g.fl - dt * 6);
      if (g.hp <= 0) { if (g.burn > 0 && (g.burn -= dt) > 0 && Math.random() < dt * 5) this._part(g.x, y, rand(-4, 4) * u, spd * 0.4, rand(1, 1.8), rand(10, 16) * u, this.tx.smoke, 1.5, true); continue; }
      if (y < 10 || y > H) continue;
      const want = Math.atan2(p.y - y, p.x - g.x); g.a += Math.atan2(Math.sin(want - g.a), Math.cos(want - g.a)) * Math.min(1, dt * 2.5);
      if ((g.cd -= dt) <= 0) { g.cd = rand(2.6, 5) / (0.35 + act.red); if (y > H * 0.04 && y < p.y - 90 * u) { const m = 14 * u; this._aim(g.x + Math.cos(g.a) * m, y + Math.sin(g.a) * m, (g.kind === 'sam' ? 150 : 200) * u, g.kind === 'aa' ? 2 : 1, 0.12, g.kind === 'sam'); this._s({ aa: 'G01', sam: 'G02', tank: 'G03', naval: 'G04' }[g.kind], g.x, { vol: 0.8 }); } }
    }
    if ((this.cloudCd = (this.cloudCd ?? 1) - dt) <= 0) { this.cloudCd = rand(2.5, 6) / (0.5 + this.wxv.storm + this.wxv.fog) / QL[this.q || 0].cloud; const hi = Math.random() < 0.3; this.clouds.push({ x: rand(-0.1, 1.1) * W, y: -120 * u, sc: rand(0.8, 1.8) * u * 1.4, i: (Math.random() * 3) | 0, hi, v: hi ? 1.9 : 1.4 }); }
    for (const c of this.clouds) c.y += spd * c.v * dt; this.clouds = this.clouds.filter((c) => c.y < H + 200 * c.sc);

    // 旗舰：高度 = 价格在近 5 分钟区间的位置；水平方向缓慢游走 + 闪避子弹 + 对准最近的大敌
    const q = this.pq; let ty = q.px ? clamp(this._yOf(q.px), this.yTop, this.yBot) : this.yBot;
    if (this.cele && this.cele.side === 'red') ty = Math.min(this.yBot + 30 * u, ty + 60 * u);
    const Wr = Math.min(W * 0.32, H * 0.55); let tx = W / 2 + Math.sin(this.t * 0.31) * Wr * 0.6 + Math.sin(this.t * 0.13 + 1) * Wr * 0.4;
    let big = null; for (const e of this.E) if (e.kind !== 'small' && e.kind !== 'escort' && e.hp > 0 && e.y > 0 && (!big || e.max > big.max)) big = e;
    if (big) tx = lerp(tx, big.x, 0.45);
    let dodge = 0; for (const b of this.EB) { const dy = p.y - b.y; if (dy > 0 && dy < 120 * u && Math.abs(b.x - p.x) < 80 * u) dodge += (p.x > b.x ? 1 : -1) * (1 - dy / (120 * u)); }
    tx = clamp(tx + clamp(dodge, -2, 2) * 50 * u, 110 * u, W - 110 * u);
    const ovx = p.x, ovy = p.y; p.x += (tx - p.x) * Math.min(1, dt * 1.2); p.y += (ty - p.y) * Math.min(1, dt * 1.8);
    p.adv = (p.adv || 0) + (clamp(-(p.y - ovy) / Math.max(dt, 1e-3) / (60 * u), -1, 1) - (p.adv || 0)) * Math.min(1, dt * 5); // 前进（上移）为正、后退为负
    p.vx = (p.x - ovx) / Math.max(dt, 1e-3); p.bank += (clamp(p.vx / (160 * u), -1, 1) - p.bank) * Math.min(1, dt * 4);
    p.hit = Math.max(0, p.hit - dt * 3); this.shieldA = Math.max(0, this.shieldA - dt * 2); p.muz = Math.max(0, (p.muz || 0) - dt);
    { const b = p.bank, cur = p.pose || 'C'; let ps = cur === 'L' ? (b < -0.2 ? 'L' : 'C') : cur === 'R' ? (b > 0.2 ? 'R' : 'C') : (b < -0.35 ? 'L' : b > 0.35 ? 'R' : 'C'); if (cur === 'C' || cur === 'D') ps = b < -0.35 ? 'L' : b > 0.35 ? 'R' : 'C'; p.pose = this.front < 0.3 ? 'D' : ps; } // 左右移动切倾斜姿态（带回差，不来回闪）；多头明显弱势换受损版
    // 僚机：多军总攻时加入
    const wantWing = this.surge === 'blue' ? 4 : 0;
    if (this.wing.length < wantWing && !this.wing.length) this._s('P13', p.x);
    while (this.wing.length < wantWing) { const i = this.wing.length, s = i % 2 ? 1 : -1, row = i >> 1; this.wing.push({ ox: s * (150 + row * 90) * u, oy: (40 + row * 50) * u, x: p.x + s * 200 * u, y: H + 80 * u, leave: false }); }
    if (!wantWing) for (const w of this.wing) w.leave = true;
    for (const w of this.wing) { const wx = w.leave ? w.x + Math.sign(w.ox) * 300 * u : p.x + w.ox + Math.sin(this.t * 2 + w.ox) * 8 * u, wy = w.leave ? H + 120 * u : p.y + w.oy; w.x += (wx - w.x) * Math.min(1, dt * 2.5); w.y += (wy - w.y) * Math.min(1, dt * 2.5); }
    this.wing = this.wing.filter((w) => !(w.leave && w.y > H + 60 * u));
    this._updSW(dt); // KIT/03「侧风」：母舰在场时飞来截击

    // 旗舰开火：机炮（火力等级随近 10 秒主动买入强度）
    const lvl = 1 + (act.blue > 0.25) + (act.blue > 0.7) + (act.blue > 1.3) + (this.surge === 'blue');
    this.fireCd -= dt;
    if (this.fireCd <= 0) {
      this.fireCd = act.blue > 0.03 || this.burst ? 1 / (5 + 7 * Math.min(1.5, act.blue)) : 0.34;
      if (this.burst) this.burst--;
      const a = this._pa(), k = this._pk(), streams = [[2, 0], [2, 0.06], [3, 0.08], [4, 0.09], [5, 0.1]][lvl - 1]; p.muz = 0.06; p.muzI = (p.muzI || 0) + 1; this._s('P01', p.x); this._s('P02', p.x); if (lvl > (this._lvl || 1)) this._s('P12', p.x); this._lvl = lvl;
      for (const [i, g] of a.guns.slice(0, 2).entries()) this.PB.push({ kind: 'vul', x: p.x + (g[0] - a.w / 2) * k, y: p.y + (g[1] - a.h / 2) * k, vx: 0, vy: -900 * u, dmg: 1 });
      const n = streams[0] - 2, sp = streams[1]; if (n > 0) this._s('P03', p.x);
      for (let i = 0; i < n; i++) { const off = (i - (n - 1) / 2) * sp; this.PB.push({ kind: 'pb', x: p.x, y: p.y - 60 * u, vx: Math.sin(off) * 760 * u, vy: -Math.cos(off) * 760 * u, dmg: 1 }); }
      for (const w of this.wing) this.PB.push({ kind: 'vul', x: w.x, y: w.y - 20 * u, vx: 0, vy: -900 * u, dmg: 1 });
    }
    // 空军：没有大单时也按近 10 秒主动卖出强度稀疏地来几架
    this.spawnCd -= dt; this.idleCd -= dt;
    if (this.idleCd <= 0) { this.idleCd = 1.6 / (0.25 + act.red); if (this._count('small') < 6 + act.red * 4) this._spawn('small'); }
    if (this.surge === 'red' && (this.waveCd -= dt) <= 0) { this.waveCd = 1.5; this._wave(); }
    // 敌机移动、开火
    for (const e of this.E) {
      e.t += dt; e.flash = Math.max(0, e.flash - dt * 6);
      if (e.tur) for (const t of e.tur) { t.fl = Math.max(0, t.fl - dt * 6); if (t.hp <= 0) continue; const [tx2, ty2] = this._at(e, t.x, t.y), want = Math.atan2(p.y - ty2, p.x - tx2); t.a += Math.atan2(Math.sin(want - t.a), Math.cos(want - t.a)) * Math.min(1, dt * 3); }
      if (e.kind === 'small') {
        if (e.path === 'dive') { e.y += e.vy * dt; e.x = e.x0 + Math.sin(e.t * 1.6 + e.ph) * e.amp; }
        else if (e.path === 'swoop') { e.y += e.vy * dt * (e.y > H * 0.45 ? 0.6 : 1); e.x += e.side * Math.max(0, (e.y - H * 0.25) / H) * 260 * u * dt; }
        else { e.y += e.vy * dt; e.x += e.drift * dt; }
        e.rot = Math.PI + (e.path === 'swoop' ? -e.side * clamp((e.y - H * 0.25) / H, 0, 0.6) : Math.cos(e.t * 1.6 + e.ph) * 0.25 * (e.amp / (90 * u)));
        if ((e.fireCd -= dt) <= 0) { e.fireCd = rand(1.6, 3.2) / (0.4 + act.red); if (e.y > 20 && e.y < p.y - 120 * u) { this._aim(e.x, e.y + 10 * u, 200 * u); this._s('E04', e.x, { vol: 0.7 }); } }
      } else if (e.kind === 'escort') { // 舰载机：出舱后向两侧展开、蛇行下压，定时瞄准点射；出舱前 0.58 秒不可被命中
        const v = e.sortie, lane = W * v.lane + Math.sin(e.t * 1.9 + v.i) * W * 0.075; e.ghost = e.t < 0.58;
        e.x += (lane - e.x) * (1 - Math.exp(-1.5 * dt)); e.y += dt * (e.t < 0.65 ? 80 : 46) * u; e.rot = 0;
        if (e.t >= e.fireCd && e.y < p.y - 100 * u) { e.fireCd = e.t + 2.1 / (0.6 + act.red * 0.5); this._k3fire(e, e.def.attacks[0]); this._s('E04', e.x, { vol: 0.6 }); }
      } else {
        const leaving = e.t > e.stay; e.y += ((leaving ? -300 * u : e.ty) - e.y) * Math.min(1, dt * (leaving ? 0.5 : 0.9));
        e.x = e.x0 + Math.sin(e.t * (e.kind === 'boss' ? 0.35 : 0.6) + e.ph) * (e.kind === 'boss' ? (e.k3 ? W * 0.05 : W * 0.18) : 80 * u);
        e.x0 = clamp(e.x0, e.w * 0.5, W - e.w * 0.5); e.rot = e.k3 ? Math.sin(e.t * 0.6 + e.ph) * 0.015 : Math.PI + Math.cos(e.t * 0.6 + e.ph) * 0.06; // 母舰贴图本来就朝下
        if (e.k3) this._k3boss(e, dt);
        if ((e.fireCd -= dt) <= 0 && e.y > 0) {
          const r = 0.5 + act.red;
          if (e.kind === 'mid') { e.fireCd = rand(1.4, 2.4) / r; for (let i = 0; i < 2; i++) { const [gx, gy] = this._gunPos(e, i); this._aim(gx, gy, 210 * u, 3, 0.14); } this._s('E05', e.x); }
          else if (e.kind === 'heavy') { e.fireCd = rand(2.2, 3.2) / r; const [gx, gy] = this._gunPos(e, 0); this._ringShot(gx, gy, 14, 170 * u, e.t); this.onCast && this.onCast('red', 'heavy', true); this._s('E06', e.x); }
          else if (e.k3) { e.fireCd = rand(1.9, 2.6) / r; const id = e.def.attacks[(e.ai = (e.ai || 0) + 1) % 3], md = this.k3.data.attacks[id].mode; this._k3fire(e, id); this._s(md === 'beam' ? 'E09-laser' : md === 'homing' ? 'E09-missile' : md === 'orbit' || md === 'split' || md === 'mine' ? 'E13' : pick2(['E09-heavy', 'E09-quad']), e.x); } // 母舰三种主炮轮换
          else { e.fireCd = rand(0.7, 1.1) / r; e.pat = (e.pat || 0) + 1; const [cx, cy] = [e.x, e.y + 10 * u];
            if (e.pat % 3 === 0) { this._ringShot(cx, cy, 22, 160 * u, e.t * 0.7, true); this._s('E13', cx); } else { this._s(pick2(['E09-heavy', 'E09-quad', 'E09-laser', 'E09-missile']), cx); for (let i = 0; i < 4; i++) { const [gx, gy] = this._gunPos(e, (e.pat * 2 + i) % 8); this._aim(gx, gy, 230 * u, 3, 0.12); } } }
        }
        if (leaving && e.y < -200 * u) e.gone = true;
      }
      if (e.y > H + 80 * u || e.x < -120 * u || e.x > W + 120 * u) e.gone = true;
    }
    // 卖墙战舰的炮塔开火
    for (const V of this.WV.values()) if (V.side === 'red' && V.st === 'up' && V.a > 0.8 && (V.fireCd = (V.fireCd ?? 1) - dt) <= 0) {
      if (V.k3) { V.fireCd = rand(2.4, 3.6) / (0.6 + act.red) / Math.sqrt(V.tier); this._k3fire(V, V.def.attacks[(V.ai = (V.ai || 0) + 1) % 3]); this._s('W02', V.x); continue; } // 母舰卖墙：三种主炮轮换（比 Boss 慢）
      V.fireCd = rand(1.2, 2.2) / (0.6 + act.red) / V.tier; const [gx, gy] = this._shipGun(V, (Math.random() * 4) | 0);
      this._aim(gx, gy, 200 * u, V.tier, 0.15, true); this._s('W02', gx);
    }
    // 我方子弹 / 导弹 / 激光 / 炸弹 → 命中判定
    for (const b of this.PB) {
      if (b.delay > 0) { b.delay -= dt; continue; }
      if (b.kind === 'mis') {
        b.life -= dt; let tg = null, bd = 1e9; for (const e of this.E) if (e.hp > 0 && e.y > 0) { const d = Math.hypot(e.x - b.x, e.y - b.y); if (d < bd) { bd = d; tg = e; } }
        const ang = tg ? Math.atan2(tg.y - b.y, tg.x - b.x) : -Math.PI / 2, sp = 620 * u, ax = Math.cos(ang) * sp - b.vx, ay = Math.sin(ang) * sp - b.vy;
        b.vx += ax * Math.min(1, dt * 3.5); b.vy += ay * Math.min(1, dt * 3.5); if (Math.random() < 0.6) this._part(b.x, b.y, 0, 0, 0.5, rand(8, 14) * u, this.tx.smoke, 1.2, true);
      }
      if (b.kind === 'k3' && this._k3step(b, dt, true)) { b.dead = true; continue; }
      b.x += b.vx * dt; b.y += b.vy * dt;
      for (const e of this.E) if (e.hp > 0 && !e.ghost && !(b.hit && b.hit.has(e)) && this._hitT(e, b.x, b.y)) {
        if (b.pierce) b.hit.add(e); else b.dead = true; const k = e.w / e.art.w; let ht = null;
        if (e.tur) for (const t of e.tur) if (t.hp > 0) { const [tx2, ty2] = this._at(e, t.x, t.y); if (Math.hypot(tx2 - b.x, ty2 - b.y) < t.r * k * 1.8) { ht = t; break; } }
        if (ht) { ht.hp -= b.dmg; ht.fl = 1; if (ht.hp <= 0) { const [tx2, ty2] = this._at(e, ht.x, ht.y); this._explode(tx2, ty2, 0.7, true); this._s('E18', tx2); e.hp -= KIND[e.kind].thp * 0.6; e.flash = 1; } } // 打掉炮塔：这一门炮不再开火，本体也受伤
        else { e.hp -= b.dmg; e.flash = 1; } if (e.k3) { if (Math.random() < 0.5) this._k3anim(b.k3 ? b.k3.impact || 'impact' : 'impact', b.x, b.y, (e.kind === 'boss' ? 38 : 24) * u); } else this._part(b.x, b.y, rand(-30, 30) * u, rand(-30, 30) * u, 0.15, (b.kind === 'mis' ? 30 : 12) * u, this.tx.fire); if (b.kind === 'mis' || (b.k3 && b.k3.mode === 'homing')) { this._explode(b.x, b.y, 0.6, true); this._s('P06', b.x); } else this._s('E14', b.x); break; }
      if (!b.dead && b.kind !== 'mis' && b.kind !== 'k3') for (const g of this.G) if (g.hp > 0) { const gy = this._gy(g.d); if (Math.abs(g.x - b.x) < GROUND[g.kind].r * u * 1.6 && Math.abs(gy - b.y) < GROUND[g.kind].r * u * 1.6) { b.dead = true; g.hp -= b.dmg; g.fl = 1; if (g.hp <= 0) { this._explode(g.x, gy, 0.9, true); this._s('G05', g.x); g.burn = 5; if (Math.random() < 0.4) this.onBoom && this.onBoom('red', 1); } break; } }
      if (!b.dead) for (const V of this.WV.values()) if (V.side === 'red' && V.st === 'up' && V.w && this._wallHit(V, b.x, b.y)) { b.dead = true; V.hit = 1; if (V.k3 && Math.random() < 0.4) this._k3anim('impact', b.x, b.y, 26 * u); this._s('W03', b.x, { vol: 0.7 }); if (Math.random() < 0.5) this._part(b.x, b.y, rand(-60, 60) * u, rand(-20, 40) * u, 0.18, 14 * u, this.tx.fire); break; }
      if (b.y < -40 || b.x < -40 || b.x > W + 40 || b.y > H + 40 || b.life <= 0) b.dead = true;
    }
    this.PB = this.PB.filter((b) => !b.dead);
    this._k3beams(dt);
    for (const R of this.wrecks) R.t += dt; this.wrecks = this.wrecks.filter((R) => R.t < R.life);
    for (const bm of this.beams) {
      bm.t += dt; const bx = p.x, top = 0;
      for (const e of this.E) if (e.hp > 0 && e.y < p.y && Math.abs(e.x - bx) < e.r + bm.w / 2) { e.hp -= 60 * dt; e.flash = 1; if (Math.random() < 0.5) this._part(e.x + rand(-10, 10) * u, e.y + e.r * 0.6, rand(-90, 90) * u, rand(-60, 20) * u, 0.25, rand(10, 22) * u, this.tx.white); }
      for (const V of this.WV.values()) if (V.side === 'red' && V.st === 'up' && V.w && Math.abs(V.x - bx) < V.w * 0.4 + bm.w / 2) { V.hit = 1; if (Math.random() < 0.4) this._part(V.x + rand(-20, 20) * u, V.y + V.h * 0.45, rand(-90, 90) * u, rand(-60, 20) * u, 0.25, rand(10, 22) * u, this.tx.white); }
      for (const b of this.EB) if (Math.abs(b.x - bx) < bm.w && b.y < p.y) b.dead = true;
      bm.top = top;
    }
    if (this.beams.some((b) => b.t >= b.dur)) this._s('P09', p.x);
    this.beams = this.beams.filter((b) => b.t < b.dur);
    for (const R of this.rings) {
      if (R.fx) { R.t += dt; R.r = R.t * R.sp; continue; } // 爆炸冲击环：只是特效
      R.t += dt; R.r = R.t * 1100 * u;
      for (const e of this.E) if (e.hp > 0 && !R.hitIds.has(e) && Math.hypot(e.x - R.x, e.y - R.y) < R.r) { R.hitIds.add(e); e.hp -= e.kind === 'boss' ? 160 : 999; e.flash = 1; }
    }
    this.rings = this.rings.filter((r) => r.t < (r.max || 1.4));
    // 击落
    for (const e of this.E) if (e.hp <= 0 && !e.gone) {
      e.gone = true; const K = KIND[e.kind]; if (e.k3 && e.kind === 'boss') this._k3sink(e); else this._explode(e.x, e.y, K.boom); this._g4kill(e); // 地表：残片坠落、母舰留残骸
      if (e.kind !== 'small' && e.kind !== 'escort' && !e.k3) { for (let i = 0; i < (e.kind === 'boss' ? 10 : 3); i++) this.delay.push({ t: 0.1 + i * 0.12, fn: () => this._explode(e.x + rand(-1, 1) * e.w * 0.4, e.y + rand(-1, 1) * e.w * 0.25, K.boom * 0.6) }); this.onBoom && this.onBoom('red', K.boom * 1.4); }
      else if (e.k3) this.onBoom && this.onBoom('red', K.boom * 1.4);
      else if (Math.random() < 0.35) this.onBoom && this.onBoom('red', 1);
      if (e.kind === 'boss') { if (this.snd) this.snd.bossDown(e.x / this.W); this.flash = 0.7; this.flashCol = 0xffe0a0; this.shake = 16; }
    }
    this.E = this.E.filter((e) => !e.gone);
    // 敌方子弹 → 撞上旗舰的护盾
    const pr = 70 * u;
    for (const b of this.EB) {
      if (b.k3 && this._k3step(b, dt, false)) { b.dead = true; continue; }
      b.x += b.vx * dt; b.y += b.vy * dt;
      const dx = b.x - p.x, dy = (b.y - p.y) * 1.3;
      if (dx * dx + dy * dy < pr * pr) { b.dead = true; p.hit = 1; this.shieldA = 1; this._s('P11', b.x); this._part(b.x, b.y, rand(-60, 60) * u, rand(-60, 60) * u, 0.25, rand(14, 24) * u, this.tx.blue); continue; }
      for (const w of this.wing) if (Math.abs(b.x - w.x) < 18 * u && Math.abs(b.y - w.y) < 18 * u) { b.dead = true; this._part(b.x, b.y, 0, 0, 0.2, 14 * u, this.tx.blue); }
      if (b.y > H + 30 || b.y < -60 || b.x < -30 || b.x > W + 30) b.dead = true;
    }
    this.EB = this.EB.filter((b) => !b.dead);
    // 粒子
    for (const arr of [this.FX, this.SM]) for (const s of arr) { s.life -= dt; s.x += s.vx * dt; s.y += s.vy * dt + (arr === this.SM ? spd * 0.6 * dt : 0); s.vx *= 1 - dt * 1.5; s.vy *= 1 - dt * 1.5; }
    for (const s of this.SM) s.rot += s.vr * dt;
    for (const d of this.DB) { d.life -= dt; d.x += d.vx * dt; d.y += d.vy * dt + spd * 0.5 * dt; d.vx *= 1 - dt * 1.2; d.vy *= 1 - dt * 1.2; d.rot += d.vr * dt; }
    for (const A of this.AN) A.t += dt;
    this.FX = this.FX.filter((s) => s.life > 0); this.SM = this.SM.filter((s) => s.life > 0); this.DB = this.DB.filter((d) => d.life > 0); this.AN = this.AN.filter((A) => A.t * A.fps < A.F.length);
    // 战损：多军弱势时旗舰冒烟
    if (this.front < 0.3 && Math.random() < (0.3 - this.front) * 6 * dt * 10) { this._s('P16', p.x, { vol: 0.7 }); const a = this._pa(), k = this._pk(), g = a.nozzles[(Math.random() * 2) | 0]; this._part(p.x + (g[0] - a.w / 2) * k * 0.6, p.y + (g[1] - a.h / 2) * k * 0.4, rand(-10, 10) * u, rand(40, 80) * u, rand(0.8, 1.4), rand(14, 26) * u, this.tx.smoke, 1.2, true); }
    // 天气：暴风雨的闪电
    if (this.wxv.storm > 0.45 && (this.lightCd -= dt) <= 0) { this.lightCd = rand(3, 9) / this.wxv.storm; this.flash = Math.max(this.flash, 0.45); this.flashCol = 0xdde8ff; this.onWeather && this.onWeather('thunder', rand(0.2, 1.2)); }
    this.flash = Math.max(0, this.flash - dt * 1.6); this.shake = Math.max(0, this.shake - dt * 18); this.warnT = Math.max(0, this.warnT - dt);
    this._updWalls(dt);
    this._g4step(dt);
  }
  // 盘口城墙 → 卖墙 = 上方悬停的空中战舰；买墙 = 旗舰下方的能量护盾带。都画在同一根价格轴上（离现价越近越靠近旗舰）
  _updWalls(dt) {
    const { u, W, H } = this, shown = new Map();
    for (const side of ['red', 'blue']) for (const w of this.walls.filter((w) => w.side === side && w.st === 'up').sort((a, b) => b.usd - a.usd).slice(0, 2)) shown.set(w.id, w);
    for (const V of this.WV.values()) if (V.st === 'up' && !shown.has(V.id) && !V.patrol) { V.st = 'gone'; V.t0 = this.t; }
    // 巡航母舰：开局 6 秒还没有卖墙母舰，或者连续 50 秒画面上没有母舰（卖墙 / Boss / 上一艘巡航的离开后起算），随机派一艘出来游走 15 秒后飞走；真卖墙或 Boss 一出现就让位
    const realRed = [...shown.values()].some((w) => w.side === 'red') || this.E.some((e) => e.kind === 'boss'), pat = [...this.WV.values()].find((V) => V.patrol && V.st === 'up');
    if (realRed) this.redSeen = this.t;
    if (pat && (realRed || this.t - pat.t0 > 15)) { pat.st = 'gone'; pat.t0 = this.t; this.redSeen = this.t; } // 从它离开起重新计 50 秒
    else if (!pat && !realRed && this.k3 && this.t - (this.redSeen ?? -44) > 50) {
      const busy = new Set([...this.WV.values()].filter((V) => V.k3 && V.a > 0).map((V) => V.k3)), ready = SHIPS3.filter((t) => this._k3ready(t) && !busy.has(t));
      if (ready.length) {
        const k3 = ready[(Math.random() * ready.length) | 0], tier = 1 + ((Math.random() * 3) | 0), id = 'patrol-' + (this.patrolN = (this.patrolN || 0) + 1);
        this.WV.set(id, { id, side: 'red', st: 'up', patrol: true, a: 0, t0: this.t, hit: 0, x: W / 2, lane: Math.random() < 0.5 ? -1 : 1, dk: 1, y: -200 * u, k3, def: this.k3.data.units[k3], tier, sc: [0.85, 1, 1.25][tier - 1], dmg: 0, usd: 0, px: null, pty: H * (0.16 + Math.random() * 0.16) });
        this.redSeen = this.t;
      }
    }
    for (const w of shown.values()) {
      let V = this.WV.get(w.id);
      if (!V) {
        let x = W / 2;
        let lane = 0;
        if (w.side === 'red') { const o = [...this.WV.values()].find((o) => o.side === 'red' && o.st === 'up'); lane = o ? -o.lane : (Math.random() < 0.5 ? -1 : 1); x = W / 2 + lane * W * 0.08; } // 两艘母舰都在中间、左右只错开一点（前后叠放，不并排）
        V = { id: w.id, side: w.side, st: 'up', a: 0, t0: this.t, hit: 0, x, lane, dk: 1, y: w.side === 'red' ? -200 * u : H + 40 };
        this.WV.set(w.id, V);
      }
      Object.assign(V, { tier: w.tier, dmg: w.dmg, usd: w.usd, px: w.px, hot: w.hot, sc: [0.85, 1, 1.25][w.tier - 1] || 1 });
    }
    for (const V of this.WV.values()) {
      V.hit = Math.max(0, V.hit - dt * 4);
      if (V.side === 'red') { // 卖墙 = KIT/03 母舰（一墙一艘，同时在场的尽量不重样）；母舰贴图没到之前先不出场
        if (!V.k3 && this.k3 && !this.k3fail) { V.k3 = this._wallType(V); V.def = this.k3.data.units[V.k3]; }
        if (V.k3 ? !this._k3ready(V.k3) : !this.k3fail) { if (V.st !== 'up') this.WV.delete(V.id); continue; }
        this._wallDim(V);
      }
      if (V.st === 'up') {
        V.a = Math.min(1, V.a + dt * 0.8);
        const py = V.px ? this._yOf(V.px) : (V.pty || 0); // 巡航母舰没有价位，随机挑一个高度
        if (V.side === 'red') V.ty = clamp(py, V.h * 0.32 + 40 * u, Math.max(this.player.y - V.h / 2 - 70 * u, H * 0.3)); // 卖墙的高度在下面统一排（前后错开）；船太大时上沿可以伸出画面
        else V.y += (clamp(py, this.player.y + 90 * u, H - 14 * u) - V.y) * Math.min(1, dt * 1.5);
        if (V.side === 'red' && V.dmg > 0.15 && Math.random() < V.dmg * dt * 8) { // 被吃掉的比例越大，冒烟越多（母舰从伤损位置冒）
          const [sx, sy] = V.k3 ? this._k3pt(V, V.def.zones[(Math.random() * Math.min(V.def.zones.length, 1 + Math.floor(V.dmg * 5))) | 0]) : [V.x + rand(-0.3, 0.3) * V.w, V.y + rand(-0.35, 0.35) * V.h];
          this._part(sx, sy, 0, rand(20, 50) * u, rand(0.8, 1.6), rand(16, 30) * u, this.tx.smoke, 1, true);
        }
      } else if (V.patrol) { const k = this.t - V.t0; V.y -= (60 + 260 * k) * u * dt; V.a = Math.max(0, V.a - dt * 0.35); if (V.y + V.h / 2 < -10) V.a = 0; } // 巡航结束：加速往上飞出画面
      else if (V.st === 'pulled' || V.st === 'gone') { V.a = Math.max(0, V.a - dt * 0.9); if (V.side === 'red') V.y -= 160 * u * dt; }
      else if (V.st === 'eaten') V.a = Math.max(0, V.a - dt * (V.side === 'red' ? 0.75 : 3));
      if (V.st !== 'up' && V.a <= 0) this.WV.delete(V.id);
    }
    // 两艘卖墙母舰前后叠放：离现价近的在前（更低、更大、画在上层），远的在后（更高、略小略暗，可以伸出画面上沿）；上下错开 30% 船身之和，部分重叠
    const reds = [...this.WV.values()].filter((V) => V.side === 'red' && V.st === 'up' && V.w && V.ty != null).sort((a, b) => a.px - b.px);
    if (reds.length > 1) {
      const [A, B] = reds, sep = (A.h + B.h) * 0.3; B.ty = Math.min(B.ty, A.ty - sep);
      const lim = B.h * 0.12, amax = Math.max(this.player.y - A.h / 2 - 70 * u, H * 0.3); if (B.ty < lim) { const d = Math.max(0, Math.min(lim - B.ty, amax - A.ty)); A.ty += d; B.ty += d; } // 后面那艘顶到画面上沿时，两艘一起往下挪（下限不低于画面 30%：旗舰飞得高时从母舰上空飞过，母舰不被顶出画面）
    }
    reds.forEach((V, i) => {
      V.dk += ((i ? 0.86 : 1) - V.dk) * Math.min(1, dt * 2);
      // 巡航：船比屏幕宽，横向来回扫（约 28 秒一个来回，两端各露到离屏边 5%），再加一点上下起伏，整艘船的样子轮流展示；前后两艘反相
      const amp = Math.max(0, V.w - W) / 2 + W * 0.05, ph = V.lane > 0 ? 0 : Math.PI;
      V.y += (V.ty + Math.sin(this.t * 0.16 + ph) * V.h * 0.1 - V.y) * Math.min(1, dt * 0.7);
      V.x += (W / 2 + Math.sin(this.t * 0.22 + ph) * amp - V.x) * Math.min(1, dt * 0.8);
    });
  }

  render() {
    const { W, H, u, P, pl, tx } = this, p = this.player, night = this._night();
    const sx = this.shake ? rand(-1, 1) * this.shake : 0, sy = this.shake ? rand(-1, 1) * this.shake : 0; this.world.position.set(sx, sy);
    for (const k in pl) pl[k].begin();
    const tone = this.wxv.tone || 0, seaT = mixNum(mixNum(0xffffff, tone >= 0 ? 0xd8fff0 : 0xe8d8e8, Math.abs(tone) * 0.6), 0x4a5a90, night * 0.75), planeT = mixNum(0xffffff, 0x9aa8d0, night * 0.6);
    // 地面（地形块）+ 地面炮台
    if (this.ter && this.ter.g4) this._g4draw(seaT, planeT);
    else if (this.ter) { const CH = this.ter.CH; for (const [i, c] of this.chunks) { const o = pl.ground.get(c.tex); o.anchor.set(0); o.position.set(0, this._gy((i + 1) * CH) - 0.5); o.width = W; o.height = CH + 1; o.tint = seaT; } }
    for (const g of this.G) {
      const y = this._gy(g.d); if (y < -30 || y > H + 30) continue; const G = GROUND[g.kind];
      if (g.hp <= 0) { const o = pl.gun.get(tx.smoke); o.position.set(g.x, y); o.scale.set(G.r * u * 2.6 / 64); o.tint = 0x000000; o.alpha = 0.55; continue; }
      const T = G.img && getKit() ? this._kitTur(G.img, 'k0', 0.25) : this._turTex(G.tur, G.pal, G.r * 1.25), o = pl.gun.get(T.tex); o.anchor.set(T.ax, T.ay); o.position.set(g.x, y); o.scale.set(u * T.s); o.rotation = g.a + Math.PI / 2; o.tint = g.fl > 0.5 ? 0xffd0c0 : seaT;
    }
    for (const c of this.clouds) { const t = tx.cloud[c.i], o = (c.hi ? pl.cloudHi : pl.cloudLo).get(t); o.position.set(c.x, c.y); o.scale.set(c.sc * 320 / t.width * (this.k2 ? 1.15 : 1)); o.alpha = (c.hi ? 0.35 : 0.55) * (this.k2 ? 1.25 : 1) * (1 - night * 0.5); o.tint = planeT; }
    const shadow = (tex, x, y, w, rot, k = 0.62) => { const o = pl.shadow.get(tex); o.position.set(x + 34 * u * k, y + 70 * u * k); o.scale.set(w / tex.width * 0.7); o.rotation = rot; o.tint = 0x000000; o.alpha = 0.28; };
    // 买墙：能量护盾带
    for (const V of this.WV.values()) if (V.side === 'blue' && tx.band2) { // 手绘护盾带：横向平铺、能量纹缓慢流动；两端发生器
      const h = (30 + V.tier * 14) * u * (1 + V.hit * 0.3), tw = 1024 * h / 128, al = V.a * (0.75 + 0.2 * Math.sin(this.t * 3) + (V.hot ? 0.25 : 0)) * (1 - V.dmg * 0.4);
      for (let x = -((this.t * 50 * u) % tw); x < W; x += tw) { const b = pl.bandTS.get(tx.band2); b.anchor.set(0, 0.5); b.position.set(x - 0.5, V.y); b.scale.set(h / 128); b.width = tw + 1; b.alpha = al; } // 左右边缘可无缝拼接
      for (const s of [-1, 1]) { const g = pl.bandGen.get(tx.gen); g.position.set(W / 2 + s * (W / 2 - 20 * u), V.y); g.scale.set(46 * u / 192); g.alpha = V.a; g.tint = planeT; }
      for (let i = 0; i < 4; i++) { const g = pl.bandFx.get(); g.position.set(((this.t * 90 * u + i * W / 4) % W), V.y); g.scale.set((26 + V.tier * 8) * u / 32); g.alpha = V.a * 0.35; }
    }
    for (const V of this.WV.values()) if (V.side === 'blue' && !tx.band2) {
      const b = pl.band.get(); b.position.set(W / 2, V.y); b.width = W; b.height = (14 + V.tier * 10) * u * (1 + V.hit * 0.3); b.alpha = V.a * (0.55 + 0.25 * Math.sin(this.t * 3) + (V.hot ? 0.3 : 0)) * (1 - V.dmg * 0.4);
      for (let i = 0; i < 6; i++) { const g = pl.bandFx.get(); g.position.set(((this.t * 60 * u + i * W / 6) % W), V.y); g.scale.set((30 + V.tier * 10) * u / 32); g.alpha = V.a * 0.5; }
    }
    // 卖墙：KIT/03 母舰，按被吃掉的比例换战损帧（> 25% 轻损、> 50% 中损、> 75% 或正被吃掉 重损）
    for (const V of [...this.WV.values()].filter((V) => V.side === 'red' && V.w).sort((a, b) => a.y - b.y)) { // 从后往前画
      const hitT = V.hit > 0.3 && Math.floor(this.t * 30) % 2 ? 0xffb0a0 : V.dk < 0.95 ? mixNum(planeT, 0x8a94ac, 0.3) : planeT; // 后面那艘略暗，拉开前后层次
      if (V.k3) { const st = V.st === 'eaten' || V.dmg > 0.75 ? 3 : V.dmg > 0.5 ? 2 : V.dmg > 0.25 ? 1 : 0, tex = this.k3t[V.def.frames[st]]; shadow(tex, V.x, V.y, V.w, 0); const o = pl.ships.get(tex); o.position.set(V.x, V.y); o.scale.set(V.w / tex.width); o.alpha = V.a; o.tint = hitT; continue; }
      const a = this.art.ship; shadow(a.tex, V.x, V.y, V.w, Math.PI); const o = pl.ships.get(a.tex); o.position.set(V.x, V.y); o.scale.set(V.w / a.w); o.rotation = Math.PI; o.alpha = V.a; o.tint = hitT; // KIT/03 加载失败时的程序占位
    }
    // 敌机（KIT/03 母舰击毁后的残骸先画，淡出）
    for (const R of this.wrecks) { const o = pl.k3w.get(R.tex); o.position.set(R.x, R.y); o.scale.set(R.k); o.rotation = R.rot; o.alpha = Math.min(1, (R.life - R.t) * 4); o.tint = planeT; }
    for (const e of this.E) {
      const a = e.art; shadow(a.tex, e.x, e.y, e.w, e.rot);
      if (a.nozzles) for (const n of a.nozzles) { const k = e.w / a.w, f = pl.enemyFx.get(tx.fire); f.position.set(e.x - (n[0] - a.w / 2) * k, e.y - (n[1] - a.h / 2) * k - 6 * u); f.scale.set((0.35 + 0.08 * Math.sin(this.t * 30 + n[0])) * e.w / 60); f.alpha = 0.85; }
      const o = pl.enemy.get(e.k3 && e.kind === 'boss' ? this.k3t[e.def.frames[e.stage]] : a.tex); o.position.set(e.x, e.y); o.scale.set(e.w / a.w); o.rotation = e.rot; o.tint = e.flash > 0.5 ? 0xffd0c0 : planeT; if (e.sortie && e.t < 0.58) o.alpha = 0.3 + 0.7 * e.t / 0.58; // 母舰按战损换帧；舰载机出舱时淡入
      if (e.tur) for (const t of e.tur) { if (t.hp <= 0) continue; const T = t.img ? this._kitTur(t.img, a.pal, t.s) : this._turTex(t.type, a.pal, t.r), [x2, y2] = this._at(e, t.x, t.y), q = pl.tur.get(T.tex); q.anchor.set(T.ax, T.ay); q.position.set(x2, y2); q.scale.set(T.s * e.w / a.w); q.rotation = t.a + Math.PI / 2; q.tint = t.fl > 0.5 ? 0xffd0c0 : planeT; }
      if (e.kind === 'boss' && a.core) { const g = pl.enemyFx.get(tx.red); g.position.set(e.x - (a.core[0] - a.w / 2) * e.w / a.w, e.y - (a.core[1] - a.h / 2) * e.w / a.w); g.scale.set(e.w / 160 * (1 + 0.15 * Math.sin(this.t * 6))); g.alpha = 0.8; }
      if (e.kind !== 'small' && e.kind !== 'escort' && e.hp < e.max) { const bar = pl.enemyFx.get(P.Texture.WHITE); bar.anchor.set(0, 0.5); bar.position.set(e.x - e.w * 0.4, e.y - (e.h ? e.h * 0.56 : e.w * 0.42)); bar.width = e.w * 0.8 * (e.hp / e.max); bar.height = 3 * u; bar.tint = 0xff5040; bar.alpha = 0.8; }
    }
    // 旗舰 + 僚机
    if (p) {
      const a = this._pa(), k = this._pk(), w = 200 * u, sq = a.kit && p.pose !== 'D' ? 0.06 : 0.18; shadow(a.tex, p.x, p.y, w, 0, 1); // 手绘有倾斜姿态，只轻微压扁
      for (const w2 of this.wing) shadow(this.art.wing.tex, w2.x, w2.y, 60 * u, 0, 0.8);
      for (const n of a.nozzles) { const f = pl.playerFx.get(); f.anchor.set(0.5, 0.15); f.position.set(p.x + (n[0] - a.w / 2) * k * (1 - Math.abs(p.bank) * sq), p.y + (n[1] - a.h / 2) * k); f.scale.set(a.kit ? 0.62 * u : 0.9 * u * (n[0] === a.w / 2 ? 0.6 : 1), (1.1 + 0.25 * Math.sin(this.t * 40 + n[0]) + 0.3 * Math.min(1, this.activity.blue)) * u * (1 + Math.max(0, p.adv) * 0.9 - Math.max(0, -p.adv) * 0.45)); } // 前进时加力燃烧、尾焰拉长；后退时收油门
      if (this.front > 0.72) { const g = pl.playerFx.get(tx.fire); g.position.set(p.x, p.y); g.scale.set(w / 40 * (1 + 0.05 * Math.sin(this.t * 4))); g.alpha = (this.front - 0.72) * 1.4; g.tint = 0xffd070; }
      const o = pl.player.get(a.tex); o.position.set(p.x, p.y); o.scale.set(k * (1 - Math.abs(p.bank) * sq), k);
      if (p.muz > 0 && tx.muz) for (const g of a.guns.slice(0, 2)) { const f = pl.playerFx.get(tx.muz[p.muzI % 2]); f.anchor.set(0.5, 117 / 128); f.position.set(p.x + (g[0] - a.w / 2) * k * (1 - Math.abs(p.bank) * sq), p.y + (g[1] - a.h / 2) * k); f.scale.set(0.22 * u * (0.8 + p.muz * 4)); } o.tint = p.hit > 0.6 && Math.floor(this.t * 30) % 2 ? 0xd0e8ff : planeT;
      for (const w2 of this.wing) { const wa = this.art.wing, kw = 60 * u / wa.w; for (const n of wa.kit ? wa.nozzles : [[wa.w / 2, wa.h - 2]]) { const f = pl.playerFx.get(); f.anchor.set(0.5, 0.15); f.position.set(w2.x + (n[0] - wa.w / 2) * kw, w2.y + (n[1] - wa.h / 2) * kw); f.scale.set((wa.kit ? 0.3 : 0.45) * u, (wa.kit ? 0.45 : 0.6) * u); } const o2 = pl.player.get(wa.tex); o2.position.set(w2.x, w2.y); o2.scale.set(kw); o2.tint = planeT; }
      this._drawSW(shadow, planeT);
      if (this.shieldA > 0) { const s = pl.playerFx.get(tx.shield2 || tx.shield); s.anchor.set(0.5); s.position.set(p.x, p.y); if (tx.shield2) s.scale.set(w * 1.12 / tx.shield2.width); else s.scale.set(w * 1.05 / 256, w * 0.85 / 256); s.alpha = this.shieldA * 0.9; }
    }
    // 我方弹药
    for (const b of this.PB) {
      if (b.delay > 0) continue;
      if (b.kind === 'k3') { const a = b.k3, o = pl.k3pb.get(b.tex); o.position.set(b.x, b.y); o.width = a.w * u * 1.2; o.height = a.h * u * 1.2; o.rotation = b.ang + (a.spin || 0) * b.age; continue; }
      const am = this.ammo;
      if (b.kind === 'mis') { const o = pl.mis.get(am.mis.tex); o.position.set(b.x, b.y); o.rotation = Math.atan2(b.vy, b.vx) + Math.PI / 2; o.scale.set(u * am.mis.s); const f = pl.fx.get(tx.fire); f.position.set(b.x - b.vx * 0.02, b.y - b.vy * 0.02); f.scale.set(0.3 * u); }
      else if (b.kind === 'pb') { const o = pl.pbul.get(am.pb.tex); o.position.set(b.x, b.y); o.scale.set(am.pb.s * u); }
      else { const o = pl.pbul.get(am.vul.tex); o.anchor.set(0.5, am.vul.ay); o.position.set(b.x, b.y); o.scale.set(u * am.vul.s); }
    }
    for (const bm of this.beams) {
      const k = Math.min(1, bm.t / 0.08) * Math.min(1, (bm.dur - bm.t) / 0.25), y0 = p.y - 80 * u;
      if (tx.beam2) { // 手绘激光：竖向平铺，光纹往上流
        const bw = Math.max(1, bm.w * 1.9 * (1 + 0.12 * Math.sin(this.t * 50)) * k), th = 512 * bw / 128;
        for (let y = y0, i = 0; y > 0; y -= th, i++) { const o = pl.beamTS.get(tx.beam2); o.anchor.set(0.5, 1); o.position.set(p.x, y + 0.5); o.width = bw; o.height = th + 1; o.scale.x *= (i + Math.floor(this.t * 24)) % 2 ? -1 : 1; } // 上下可无缝拼接，从炮口往上接到屏幕顶；左右翻转交替制造闪动
        const g = pl.fx.get(tx.beamS); g.position.set(p.x, y0); g.scale.set(bm.w * 3.2 / 256 * k); g.rotation = this.t * 3; continue;
      }
      const o = pl.beam.get(); o.anchor.set(0.5, 1); o.position.set(p.x, y0); o.width = bm.w * (1 + 0.15 * Math.sin(this.t * 50)) * k; o.height = p.y;
      const g = pl.fx.get(tx.white); g.position.set(p.x, y0); g.scale.set(bm.w / 20 * k);
    }
    for (const R of this.rings) { const m = R.max || 1.4, o = pl.fx.get(tx.ring2 || tx.ring); o.position.set(R.x, R.y); o.scale.set(tx.ring2 ? R.r / (tx.ring2.width * 0.44) : R.r / 110); o.alpha = Math.max(0, 1 - R.t / m) * (R.fx ? 0.7 : 1); o.tint = tx.ring2 ? 0xffffff : 0xfff4d0; }
    // 爆炸 / 烟
    for (const s of this.FX) { const k = s.life / s.max, o = pl.fx.get(s.tex); o.position.set(s.x, s.y); o.scale.set(s.size * (1 + s.grow * (1 - k)) / 64); o.alpha = Math.min(1, k * 1.6); }
    for (const s of this.SM) { const k = s.life / s.max, o = pl.smoke.get(s.tex); o.position.set(s.x, s.y); o.scale.set(s.size * (1 + s.grow * (1 - k)) / (s.tex.cwBase || 64)); o.rotation = s.rot; o.alpha = k * 0.85; }
    for (const d of this.DB) { const o = pl.deb.get(d.tex); o.position.set(d.x, d.y); o.rotation = d.rot; o.scale.set(d.size / 40); o.alpha = Math.min(1, d.life * 3); o.tint = planeT; }
    for (const A of this.AN) { const f = Math.min(A.F.length - 1, Math.floor(A.t * A.fps)), o = pl.boom.get(A.F[f]); o.position.set(A.x, A.y); o.rotation = A.rot; o.scale.set(A.size / A.F[f].width * (A.flip ? -1 : 1), A.size / A.F[f].width); }
    // 敌方子弹（画在最上层，便于看清弹幕）
    for (const s of this.EBM.concat(this.PBM)) { const a = s.k3, len = a.length * u, o = pl.k3beam.get(s.tex); o.position.set(s.x + Math.sin(s.ang) * len / 2, s.y - Math.cos(s.ang) * len / 2); o.width = a.w * u * 1.2 * (0.84 + 0.16 * Math.sin(s.age * 70)); o.height = len; o.rotation = s.ang; o.alpha = Math.min(1, (a.life - s.age) * 8); }
    { const am = this.ammo; for (const b of this.EB) { if (b.k3) { const a = b.k3, o = pl.k3eb.get(b.tex); o.position.set(b.x, b.y); o.width = a.w * u * 1.2; o.height = a.h * u * 1.2; o.rotation = b.ang + (a.spin || 0) * b.age; continue; } const A = b.big ? (b.dia ? am.ebBigD : am.ebBig) : (b.dia ? am.ebD : am.eb), o = pl.ebul.get(A.tex); o.position.set(b.x, b.y); o.scale.set(A.s * u * (1 + 0.12 * Math.sin(this.t * 20 + b.x))); if (b.dia) o.rotation = Math.atan2(b.vy, b.vx) + Math.PI / 2; } }
    // 天气
    const v = this.wxv;
    if (v.storm > 0.05) for (let i = 0, n = Math.round(140 * v.storm); i < n; i++) { const o = pl.rain.get(); const ph = (i * 97.3 + this.t * 900) % (H + 60); o.position.set((i * 137.7 + this.t * 140) % (W + 40) - 20, ph - 30); o.rotation = -0.18; o.scale.set(0.6 * u, 1.1 * u); o.alpha = 0.35 * v.storm; }
    this.ovDark.alpha = v.storm * 0.35 + night * 0.15; this.ovRed.alpha = v.erupt * 0.16 + v.blood * 0.18; this.ovGold.alpha = v.glory * 0.14; this.ovFog.alpha = v.fog * 0.3;
    this.ovFlash.alpha = this.flash; this.ovFlash.tint = this.flashCol;
    for (const k in pl) pl[k].end();
    this.R.render(this.stage);
    this._hud();
  }
  _night() { if (!this._skyT || this.t - this._skyT > 10) { this._skyT = this.t; this._nightV = 1 - skyState().D; } return this._nightV; }
  // DOM 叠加：右侧价格轴（5 分钟高低、现价 = 旗舰高度）、墙的标签、Boss 来袭的 WARNING
  _hud() {
    if ((this._hudT = (this._hudT || 0) + 1) % 4) return;
    const q = this.pq, h = this.hudEl, { u } = this;
    if (q.px && q.half) {
      const yh = this._yOf(q.hi), yl = this._yOf(q.lo), yn = this.player.y;
      h.axis.style.display = ''; h.axis.style.top = (yh - 2) + 'px'; h.axis.style.height = Math.max(4, yl - yh + 4) + 'px';
      h.hi.textContent = tr('airHi') + ' ' + fmtPx(q.hi); h.lo.textContent = tr('airLo') + ' ' + fmtPx(q.lo); h.now.textContent = fmtPx(q.px);
      h.now.style.top = (yn - yh) + 'px';
    } else h.axis.style.display = 'none';
    h.warn.classList.toggle('on', this.warnT > 0);
    this._syncTags();
  }
  _syncTags() {
    if (!this.hudEl) return; const h = this.hudEl, list = [...this.WV.values()].filter((V) => V.st === 'up' && V.a > 0.3);
    while (h.tags.length < list.length) { const d = document.createElement('div'); d.className = 'ah-tag'; this.hud.appendChild(d); h.tags.push(d); }
    h.tags.forEach((d, i) => {
      const V = list[i]; if (!V) { d.style.display = 'none'; return; }
      d.style.display = ''; d.className = 'ah-tag ' + V.side;
      const y = V.side === 'red' ? V.y + V.h / 2 + 28 * this.u : V.y - 22 * this.u, x = V.side === 'red' ? V.x + (V.dk < 0.95 ? V.lane * this.W * 0.2 : 0) : this.W * 0.18; // 后面那艘的标签往它偏的一侧挪，不和前面那艘的叠在一起
      const tw = d.offsetWidth || 0, cx = clamp(x, tw / 2 + 4, this.W - tw / 2 - 4), cy = clamp(y, 48 * this.u + (d.offsetHeight || 0), this.H - 8); // 母舰比屏幕宽、来回移动，标签夹在画面内
      d.style.transform = `translate(${cx}px, ${cy}px) translate(-50%, -100%)`;
      d.textContent = V.patrol ? tr('airPatrol') : `${tr(V.side === 'red' ? 'airAsk' : 'airBid')} ${fmtM(V.usd)} @ ${fmtPx(V.px)}`;
    });
  }
}
