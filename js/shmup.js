// 空战版（竖版街机飞行射击；?mode=air 或战场左下角按钮切换）：多军 = 画面下方的巨型战机，空军 = 从上方不断涌来的大小敌机。
// 纵轴就是价格：战机的高度 = 现价在近 5 分钟高低区间里的位置（涨 → 往上压，跌 → 往下退）；卖墙 / 买墙按挂单价格画在同一根价格轴上，
// 价格涨到卖墙 → 战机顶到空中战舰跟前，墙被吃掉 → 战舰爆炸。
// 主动买单 → 战机火力（小单机炮、中单导弹、大单激光、巨鲸全屏炸弹）；主动卖单 → 敌机（小单战斗机、中单炮艇、大单轰炸机、巨鲸空中要塞）和敌方弹幕。
// 接口与 Battle / GLBattle 相同（见 README 第五节），app.js 按模式二选一。
// 现阶段飞机、海面、岛屿、云都是程序绘制的占位图，手绘素材到位后替换 ART 里对应的函数即可。
import { t as tr } from './i18n.js?v=27c68cde';
import { clamp, lerp, rand, TAU, makeGlow, makeSmoke } from './battle.js?v=27c68cde';
import { skyState } from './daynight.js?v=27c68cde';
const PIXI_URL = './vendor/pixi.js?v=27c68cde';

// ---------- 小工具 ----------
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
  small() {
    const W = 120, H = 124, cx = 60, c = mk(W, H), x = c.getContext('2d');
    sym(x, cx, [[8, 50], [56, 86], [57, 98], [44, 100], [10, 92]], metal(x, cx, 57, RED));
    sym(x, cx, [[8, 98], [28, 114], [28, 121], [8, 118]], metal(x, cx, 28, GUN));
    sym(x, cx, [[0, 2], [7, 18], [11, 56], [10, 106], [5, 120], [0, 120]], metal(x, cx, 11, GUN));
    x.fillStyle = '#ffcc33'; for (const s of [1, -1]) x.fillRect(cx + s * 48 - 2, 86, 4, 10);
    canopy(x, cx, 36, 6, 13, '#ffb347');
    return { c, nozzles: [[cx, 120]] };
  },
  // 炮艇（中额卖单）
  mid() {
    const W = 190, H = 170, cx = 95, c = mk(W, H), x = c.getContext('2d');
    sym(x, cx, [[0, 8], [26, 24], [90, 92], [92, 114], [60, 120], [36, 152], [0, 162]], metal(x, cx, 92, GUN));
    sym(x, cx, [[0, 30], [20, 44], [50, 92], [24, 112], [0, 120]], metal(x, cx, 50, RED));
    for (const s of [1, -1]) turret(x, cx + s * 58, 98, 13);
    glowDot(x, cx, 72, 16, '#ff3b2a');
    for (const s of [1, -1]) { oval(x, cx + s * 22, 156, 8, 5, '#191a22'); oval(x, cx + s * 22, 156, 4, 2, '#ff9a3c'); }
    return { c, guns: [[cx - 58, 80], [cx + 58, 80]], nozzles: [[cx - 22, 158], [cx + 22, 158]] };
  },
  // 重型轰炸机（大额卖单）
  heavy() {
    const W = 310, H = 236, cx = 155, c = mk(W, H), x = c.getContext('2d');
    sym(x, cx, [[14, 66], [150, 98], [152, 126], [112, 130], [14, 126]], metal(x, cx, 152, GUN));
    x.fillStyle = '#a81f19'; for (const s of [1, -1]) { x.beginPath(); x.moveTo(cx + s * 130, 100); x.lineTo(cx + s * 150, 104); x.lineTo(cx + s * 150, 124); x.lineTo(cx + s * 130, 126); x.fill(); }
    for (const s of [1, -1]) for (const dx of [50, 98]) { pod(x, cx + s * dx, 54, 24, 76, RED); oval(x, cx + s * dx, 60, 8, 5, '#0b0b0e'); }
    sym(x, cx, [[18, 180], [72, 198], [74, 214], [18, 212]], metal(x, cx, 74, RED));
    sym(x, cx, [[0, 4], [12, 22], [20, 70], [21, 192], [12, 226], [0, 230]], metal(x, cx, 21, GUN));
    canopy(x, cx, 34, 8, 16, '#ffb347');
    turret(x, cx, 150, 12, true); turret(x, cx, 92, 10, true);
    return { c, guns: [[cx, 128], [cx, 72], [cx - 98, 56], [cx + 98, 56]], nozzles: [[cx - 98, 132], [cx - 50, 132], [cx + 50, 132], [cx + 98, 132]] };
  },
  // 空中要塞（巨鲸卖单的 Boss）
  boss() {
    const W = 580, H = 372, cx = 290, c = mk(W, H), x = c.getContext('2d');
    sym(x, cx, [[0, 4], [70, 18], [190, 74], [284, 156], [282, 220], [204, 290], [112, 344], [0, 362]], metal(x, cx, 284, DARK));
    sym(x, cx, [[0, 44], [60, 60], [150, 112], [204, 172], [150, 244], [70, 292], [0, 306]], metal(x, cx, 204, RED));
    x.strokeStyle = 'rgba(0,0,0,0.35)'; x.lineWidth = 2; for (let r = 60; r < 260; r += 40) { x.beginPath(); x.moveTo(cx - r, 172); x.lineTo(cx + r, 172); x.stroke(); }
    const g = x.createRadialGradient(cx, 172, 4, cx, 172, 52); g.addColorStop(0, '#fff6d0'); g.addColorStop(0.25, '#ff8a2a'); g.addColorStop(0.6, '#b3100a'); g.addColorStop(1, '#2a0606');
    oval(x, cx, 172, 50, 50, g, '#000');
    const T = [[-130, 118], [130, 118], [-212, 186], [212, 186], [-138, 252], [138, 252], [-64, 300], [64, 300], [0, 62]];
    for (const [dx, dy] of T) turret(x, cx + dx, dy, dx === 0 ? 20 : 16, dx === 0);
    for (const s of [1, -1]) for (const [dx, dy] of [[80, 336], [170, 296]]) { oval(x, cx + s * dx, dy, 14, 8, '#191a22'); oval(x, cx + s * dx, dy, 9, 4, '#ff7a2a'); }
    return { c, core: [cx, 172], guns: T.map(([dx, dy]) => [cx + dx, dy - 20]), nozzles: [[cx - 80, 338], [cx + 80, 338], [cx - 170, 298], [cx + 170, 298]] };
  },
  // 卖墙：悬停的空中战舰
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
function texOcean() {
  const S = 512, c = mk(S, S), x = c.getContext('2d'), r = rng32(11);
  x.fillStyle = '#0d4672'; x.fillRect(0, 0, S, S);
  const wrap = (fn) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) fn(ox, oy); };
  for (let i = 0; i < 46; i++) {
    const px = r() * S, py = r() * S, rad = 40 + r() * 120, light = r() < 0.5;
    wrap((ox, oy) => { const g = x.createRadialGradient(px + ox, py + oy, 0, px + ox, py + oy, rad); g.addColorStop(0, light ? 'rgba(30,120,165,0.28)' : 'rgba(4,30,70,0.3)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(px + ox - rad, py + oy - rad, rad * 2, rad * 2); });
  }
  for (let i = 0; i < 520; i++) {
    const px = r() * S, py = r() * S, len = 4 + r() * 14, a = 0.1 + r() * 0.35;
    x.strokeStyle = `rgba(190,235,255,${a})`; x.lineWidth = 1 + r() * 1.2;
    wrap((ox, oy) => { x.beginPath(); x.arc(px + ox, py + oy + len, len, -Math.PI * 0.72, -Math.PI * 0.28); x.stroke(); });
  }
  return c;
}
function texIsland(seed) {
  const S = 340, c = mk(S, S), x = c.getContext('2d'), r = rng32(seed), n = 28, R = [];
  for (let i = 0; i < n; i++) R.push(0.62 + r() * 0.38);
  for (let k = 0; k < 2; k++) for (let i = 0; i < n; i++) R[i] = (R[i] + R[(i + 1) % n] + R[(i + n - 1) % n]) / 3;
  const shape = (sc) => { x.beginPath(); for (let i = 0; i <= n; i++) { const a = i / n * TAU, rr = R[i % n] * sc; const px = S / 2 + Math.cos(a) * rr, py = S / 2 + Math.sin(a) * rr * 0.8; i ? x.lineTo(px, py) : x.moveTo(px, py); } x.closePath(); };
  const sh = x.createRadialGradient(S / 2, S / 2, 40, S / 2, S / 2, S / 2); sh.addColorStop(0, 'rgba(70,200,210,0.55)'); sh.addColorStop(0.75, 'rgba(50,170,200,0.3)'); sh.addColorStop(1, 'rgba(40,150,190,0)');
  x.fillStyle = sh; x.fillRect(0, 0, S, S);
  shape(150); x.strokeStyle = 'rgba(255,255,255,0.5)'; x.lineWidth = 5; x.stroke(); x.fillStyle = '#dcc68e'; x.fill();
  shape(128); const g = x.createRadialGradient(S / 2 - 30, S / 2 - 30, 10, S / 2, S / 2, 140); g.addColorStop(0, '#5a9a42'); g.addColorStop(1, '#2b5f27'); x.fillStyle = g; x.fill();
  for (let i = 0; i < 90; i++) { const a = r() * TAU, d = r() * 100, px = S / 2 + Math.cos(a) * d, py = S / 2 + Math.sin(a) * d * 0.8, rr = 4 + r() * 9; oval(x, px, py, rr, rr, `rgba(${20 + r() * 20},${60 + r() * 40},${20 + r() * 20},0.75)`); }
  return c;
}
function texCloud(seed) {
  const c = mk(320, 180), x = c.getContext('2d'), r = rng32(seed);
  for (let i = 0; i < 22; i++) { const px = 50 + r() * 220, py = 60 + r() * 60, rad = 24 + r() * 40, g = x.createRadialGradient(px, py, 0, px, py, rad); g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(px - rad, py - rad, rad * 2, rad * 2); }
  return c;
}

// 敌机参数：生命值、绘制宽度（单位 u）、碰撞半径、分值
const KIND = {
  small: { hp: 3, w: 54, r: 22, boom: 0.8 },
  mid: { hp: 18, w: 92, r: 38, boom: 1.4 },
  heavy: { hp: 64, w: 150, r: 60, boom: 2.2 },
  boss: { hp: 420, w: 330, r: 120, boom: 4 },
};
const WIN = 5 * 60000; // 价格轴：近 5 分钟高低区间（15 分钟太长，平静时一分钟只动十几像素，看不出前进后退）
const SHIP_W = 105, SHIP_HH = SHIP_W * 460 / 240 / 2; // 卖墙战舰的绘制宽度、半高（单位 u，乘以档位缩放）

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
    this.E = []; this.PB = []; this.EB = []; this.FX = []; this.SM = []; this.beams = []; this.rings = []; this.isl = []; this.clouds = []; this.kills = []; this.delay = [];
    this.wing = []; this.spawnCd = 0; this.idleCd = 1; this.fireCd = 0; this.waveCd = 0; this.lightCd = 6; this.shieldA = 0; this.warnT = 0; this.cele = null;
    this.player = null; this.scroll = 0;
  }
  async _init() {
    const P = await import(PIXI_URL);
    const glc = document.createElement('canvas'); glc.className = 'battle-gl'; glc.setAttribute('aria-hidden', 'true');
    this.cv.after(glc); this.cv.style.display = 'none'; this.glc = glc;
    const r0 = glc.getBoundingClientRect();
    this.res = Math.min(window.devicePixelRatio || 1, 2);
    this.R = await P.autoDetectRenderer({ preference: 'webgl', canvas: glc, width: Math.max(1, r0.width), height: Math.max(1, r0.height), resolution: this.res, antialias: true, background: '#0a2f52', autoDensity: false, powerPreference: 'high-performance', hello: false });
    this.P = P;
    const T = (c) => P.Texture.from(c, true);
    const fx = texFx(); this.tx = {}; for (const [k, v] of Object.entries(fx)) this.tx[k] = T(v);
    this.art = {}; for (const k of Object.keys(ART)) { const a = ART[k](); this.art[k] = { ...a, tex: T(a.c), w: a.c.width, h: a.c.height }; }
    this.tx.ocean = T(texOcean()); this.tx.isl = [3, 17, 29].map((s) => T(texIsland(s))); this.tx.cloud = [5, 9, 23].map((s) => T(texCloud(s)));
    // 图层（从下到上）
    const C = () => new P.Container(), st = this.stage = C(), world = this.world = C(); st.addChild(world);
    const L = this.L = {}; for (const k of ['ocean', 'isl', 'cloudLo', 'shadow', 'band', 'ships', 'enemy', 'pbul', 'player', 'fx', 'smoke', 'ebul', 'cloudHi', 'wx']) { L[k] = C(); world.addChild(L[k]); }
    const pool = (layer, tex, blend) => new Pool(P, L[layer], tex, blend);
    this.pl = {
      ocean: pool('ocean', this.tx.ocean), isl: pool('isl'), cloudLo: pool('cloudLo'), shadow: pool('shadow'), band: pool('band', this.tx.band, 'add'), bandFx: pool('band', this.tx.blue, 'add'),
      ships: pool('ships'), shipFx: pool('ships', this.tx.fire, 'add'), enemy: pool('enemy'), enemyFx: pool('enemy', this.tx.fire, 'add'),
      pbul: pool('pbul', this.tx.vul, 'add'), beam: pool('pbul', this.tx.beam, 'add'), mis: pool('pbul', this.tx.mis), player: pool('player'), playerFx: pool('player', this.tx.flame, 'add'),
      fx: pool('fx', this.tx.fire, 'add'), smoke: pool('smoke', this.tx.smoke), ebul: pool('ebul', this.tx.eb, 'add'), cloudHi: pool('cloudHi'), rain: pool('wx', this.tx.line, 'add'),
    };
    const ov = (blend) => { const s = new P.Sprite(P.Texture.WHITE); s.blendMode = blend; L.wx.addChild(s); return s; };
    this.ovDark = ov('normal'); this.ovRed = ov('normal'); this.ovGold = ov('add'); this.ovFog = ov('normal'); this.ovFlash = ov('add');
    // HUD（价格轴、墙的标签、WARNING）用 DOM 叠加，文字清晰
    const hud = this.hud = document.createElement('div'); hud.className = 'air-hud'; glc.after(hud);
    hud.innerHTML = '<div class="ah-axis"><i class="ah-hi"></i><i class="ah-lo"></i><i class="ah-now"></i></div><div class="ah-warn">WARNING</div>';
    this.hudEl = { axis: hud.querySelector('.ah-axis'), hi: hud.querySelector('.ah-hi'), lo: hud.querySelector('.ah-lo'), now: hud.querySelector('.ah-now'), warn: hud.querySelector('.ah-warn'), tags: [] };
    glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); console.warn('空战版 WebGL 上下文丢失'); });
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(glc);
    if (window.IntersectionObserver) new IntersectionObserver((es) => { this.onScreen = es[es.length - 1].isIntersecting; }, { rootMargin: '60px' }).observe(glc);
    this.gl = true; this.ready = true;
    this.resize();
  }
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
    if (!this.player) this.player = { x: this.W / 2, y: this.yBot + 60 * this.u, vx: 0, bank: 0, hit: 0 };
    else if (oW && oH) { const sx = this.W / oW, sy = this.H / oH; for (const o of [this.player, ...this.E, ...this.wing]) { o.x *= sx; o.y *= sy; } }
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
  setSiege() {}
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
    if (e.type === 'eaten') {
      if (V.side === 'red') { for (let i = 0; i < 9; i++) this.delay.push({ t: i * 0.13, fn: () => this._explode(V.x + rand(-0.4, 0.4) * SHIP_W * this.u * V.sc, V.y + rand(-0.9, 0.9) * SHIP_HH * this.u * V.sc, rand(1, 2.2)) }); this.delay.push({ t: 1.2, fn: () => { this._explode(V.x, V.y, 4.5); this.shake = Math.max(this.shake, 12); this.onBoom && this.onBoom('red', 5); } }); }
      else { this.flash = 0.35; this.flashCol = 0x80c8ff; for (let i = 0; i < 40; i++) this._part(rand(0, this.W), V.y + rand(-8, 8), rand(-80, 80), rand(-160, 60), rand(0.6, 1.2), rand(6, 14), this.tx.blue); this.onBoom && this.onBoom('blue', 3); }
    }
    return true;
  }

  // ---------- 生成 ----------
  _count(kind) { let n = 0; for (const e of this.E) if (e.kind === kind) n++; return n; }
  _spawn(kind, usd) {
    const { W, H, u } = this, K = KIND[kind];
    const e = { kind, hp: K.hp, max: K.hp, t: 0, flash: 0, fireCd: rand(0.6, 1.6), r: K.r * u, w: K.w * u };
    if (kind === 'small') {
      e.x = rand(W * 0.08, W * 0.92); e.y = -40 * u; e.path = Math.random() < 0.5 ? 'dive' : 'swoop'; e.vy = rand(110, 170) * u; e.ph = rand(0, TAU); e.amp = rand(30, 90) * u; e.x0 = e.x;
      if (e.path === 'swoop') { e.side = e.x < W / 2 ? 1 : -1; }
    } else if (kind === 'mid') { e.x = rand(W * 0.15, W * 0.85); e.y = -80 * u; e.ty = rand(H * 0.1, H * 0.3); e.stay = rand(8, 13); e.ph = rand(0, TAU); e.x0 = e.x; }
    else if (kind === 'heavy') { e.x = rand(W * 0.25, W * 0.75); e.y = -130 * u; e.ty = rand(H * 0.12, H * 0.24); e.stay = rand(14, 20); e.ph = rand(0, TAU); e.x0 = e.x; }
    else { // Boss：同时只有一架；再来巨鲸卖单就给它回血
      const b = this.E.find((x) => x.kind === 'boss' && x.hp > 0);
      if (b) { b.hp = Math.min(b.max, b.hp + b.max * 0.5); b.stay = Math.max(b.stay - b.t, 0) + 25; b.t = 0; this.onWhale && this.onWhale('red', usd); return; }
      e.x = W / 2; e.y = -200 * u; e.ty = H * 0.24; e.stay = 35; e.ph = 0; e.x0 = e.x; this.warnT = 2.4; this.shake = 6;
      this.onWhale && this.onWhale('red', usd);
    }
    this.E.push(e);
  }
  _wave() { // 空军总攻：V 字编队
    const { W, u } = this, cx = rand(W * 0.2, W * 0.8), dir = Math.random() < 0.5 ? -1 : 1;
    for (let i = 0; i < 5; i++) { const off = i - 2; this.E.push({ kind: 'small', hp: 3, max: 3, t: 0, flash: 0, fireCd: rand(0.5, 1.5), r: 22 * u, w: 54 * u, x: cx + off * 46 * u, x0: cx + off * 46 * u, y: -40 * u - Math.abs(off) * 34 * u, path: 'form', vy: 150 * u, drift: dir * 30 * u, ph: 0, amp: 0 }); }
  }
  _aim(x, y, spd, n = 1, spread = 0.18, big = false) {
    if (this.EB.length > 320) return;
    const p = this.player, a0 = Math.atan2(p.y - y, p.x - x);
    for (let i = 0; i < n; i++) { const a = a0 + (i - (n - 1) / 2) * spread; this.EB.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, big }); }
  }
  _ringShot(x, y, n, spd, a0 = 0, big = false) { if (this.EB.length > 320) return; for (let i = 0; i < n; i++) { const a = a0 + i / n * TAU; this.EB.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, big }); } }
  _gunPos(e, i) { // 敌机炮口的屏幕坐标（贴图坐标 → 旋转 180° 后的屏幕坐标）
    const a = this.art[e.kind], g = a.guns ? a.guns[i % a.guns.length] : [a.w / 2, 0], k = e.w / a.w;
    return [e.x - (g[0] - a.w / 2) * k, e.y - (g[1] - a.h / 2) * k];
  }
  _enemyShoot(usd) { // 每笔卖单：随机一架敌机开火（越大的单弹越多）
    const vis = this.E.filter((e) => e.y > 0 && e.y < this.H * 0.7 && e.hp > 0); if (!vis.length) return;
    const e = vis[(Math.random() * vis.length) | 0], n = clamp(1 + Math.floor(Math.log2(usd / this.th.small)), 1, 7);
    const [gx, gy] = this._gunPos(e, (Math.random() * 9) | 0); this._aim(gx, gy, rand(170, 230) * this.u, n, 0.16, usd >= this.th.heavy);
  }
  _barrage() { const { W, u } = this; for (let i = 0; i < 7; i++) this._aim(W * (0.1 + i * 0.13), -10, 240 * u, 3, 0.12, true); this.shake = Math.max(this.shake, 8); }
  _missiles(n) {
    const p = this.player, a = this.art.player, k = this._pk();
    for (let i = 0; i < n; i++) { const g = a.pods[i % 2]; this.PB.push({ kind: 'mis', x: p.x + (g[0] - a.w / 2) * k, y: p.y + (g[1] - a.h / 2) * k, vx: (i % 2 ? 1 : -1) * rand(120, 260) * this.u, vy: rand(-80, 40) * this.u, dmg: 6, life: 3, delay: Math.floor(i / 2) * 0.08 }); }
    this.onCast && this.onCast('blue', 'shell', true);
  }
  _laser(usd) { this.beams.push({ t: 0, dur: 1.1, w: (22 + 16 * Math.min(1, usd / this.th.whale)) * this.u }); this.onCast && this.onCast('blue', 'heavy'); this.shake = Math.max(this.shake, 3); }
  _bomb(usd) {
    const p = this.player; this.rings.push({ x: p.x, y: p.y, r: 0, t: 0, hitIds: new Set() });
    this.flash = 0.8; this.flashCol = 0xffffff; this.shake = 14; this.EB.length = 0;
    for (let i = 0; i < 30; i++) this._part(p.x, p.y, rand(-400, 400) * this.u, rand(-400, 400) * this.u, rand(0.5, 1), rand(18, 40), this.tx.white);
    this.onWhale && this.onWhale('blue', usd);
  }
  _pk() { return 200 * this.u / this.art.player.w; } // 旗舰贴图 → 屏幕缩放

  // ---------- 粒子 ----------
  _part(x, y, vx, vy, life, size, tex, grow = 0.6, smoke = false) { if (this.FX.length + this.SM.length > 900) return; (smoke ? this.SM : this.FX).push({ x, y, vx, vy, life, max: life, size, tex, grow }); }
  _explode(x, y, power = 1) {
    const u = this.u, tx = this.tx;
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
    if (document.hidden || !this.onScreen || !this.W) return;
    this.update(dt); this.render();
  }
  update(dt) {
    const { W, H, u, th } = this, p = this.player; this.t += dt; this.rt = this.t;
    this.front += (this.frontTarget - this.front) * Math.min(1, dt * 1.5);
    for (const k of Object.keys(this.wxv)) this.wxv[k] += ((this.wxT[k] || 0) - this.wxv[k]) * Math.min(1, dt * 0.6);
    for (const d of this.delay) d.t -= dt; for (const d of this.delay.filter((x) => x.t <= 0)) d.fn(); this.delay = this.delay.filter((x) => x.t > 0);
    if (this.cele && (this.cele.t += dt) > 3) this.cele = null;
    const act = this.activity, spd = (42 + 46 * Math.min(2, act.blue + act.red)) * u * (this.surge ? 1.4 : 1);
    this.scroll += spd * dt;
    // 背景：岛屿、云
    if ((this.islCd = (this.islCd ?? 2) - dt) <= 0) { this.islCd = rand(5, 12); const sc = rand(0.5, 1.1) * u * 1.4; this.isl.push({ x: rand(-0.05, 1.05) * W, y: -200 * sc, sc, i: (Math.random() * 3) | 0, rot: rand(0, TAU) }); }
    for (const s of this.isl) s.y += spd * dt; this.isl = this.isl.filter((s) => s.y < H + 260 * s.sc);
    if ((this.cloudCd = (this.cloudCd ?? 1) - dt) <= 0) { this.cloudCd = rand(2.5, 6) / (0.5 + this.wxv.storm + this.wxv.fog); const hi = Math.random() < 0.3; this.clouds.push({ x: rand(-0.1, 1.1) * W, y: -120 * u, sc: rand(0.8, 1.8) * u * 1.4, i: (Math.random() * 3) | 0, hi, v: hi ? 1.9 : 1.4 }); }
    for (const c of this.clouds) c.y += spd * c.v * dt; this.clouds = this.clouds.filter((c) => c.y < H + 200 * c.sc);

    // 旗舰：高度 = 价格在近 5 分钟区间的位置；水平方向缓慢游走 + 闪避子弹 + 对准最近的大敌
    const q = this.pq; let ty = q.px ? clamp(this._yOf(q.px), this.yTop, this.yBot) : this.yBot;
    if (this.cele && this.cele.side === 'red') ty = Math.min(this.yBot + 30 * u, ty + 60 * u);
    const Wr = Math.min(W * 0.32, H * 0.55); let tx = W / 2 + Math.sin(this.t * 0.31) * Wr * 0.6 + Math.sin(this.t * 0.13 + 1) * Wr * 0.4;
    let big = null; for (const e of this.E) if (e.kind !== 'small' && e.hp > 0 && e.y > 0 && (!big || e.max > big.max)) big = e;
    if (big) tx = lerp(tx, big.x, 0.45);
    let dodge = 0; for (const b of this.EB) { const dy = p.y - b.y; if (dy > 0 && dy < 120 * u && Math.abs(b.x - p.x) < 80 * u) dodge += (p.x > b.x ? 1 : -1) * (1 - dy / (120 * u)); }
    tx = clamp(tx + clamp(dodge, -2, 2) * 50 * u, 110 * u, W - 110 * u);
    const ovx = p.x, ovy = p.y; p.x += (tx - p.x) * Math.min(1, dt * 1.2); p.y += (ty - p.y) * Math.min(1, dt * 1.8);
    p.adv = (p.adv || 0) + (clamp(-(p.y - ovy) / Math.max(dt, 1e-3) / (60 * u), -1, 1) - (p.adv || 0)) * Math.min(1, dt * 5); // 前进（上移）为正、后退为负
    p.vx = (p.x - ovx) / Math.max(dt, 1e-3); p.bank += (clamp(p.vx / (160 * u), -1, 1) - p.bank) * Math.min(1, dt * 4);
    p.hit = Math.max(0, p.hit - dt * 3); this.shieldA = Math.max(0, this.shieldA - dt * 2);
    // 僚机：多军总攻时加入
    const wantWing = this.surge === 'blue' ? 4 : 0;
    while (this.wing.length < wantWing) { const i = this.wing.length, s = i % 2 ? 1 : -1, row = i >> 1; this.wing.push({ ox: s * (150 + row * 90) * u, oy: (40 + row * 50) * u, x: p.x + s * 200 * u, y: H + 80 * u, leave: false }); }
    if (!wantWing) for (const w of this.wing) w.leave = true;
    for (const w of this.wing) { const wx = w.leave ? w.x + Math.sign(w.ox) * 300 * u : p.x + w.ox + Math.sin(this.t * 2 + w.ox) * 8 * u, wy = w.leave ? H + 120 * u : p.y + w.oy; w.x += (wx - w.x) * Math.min(1, dt * 2.5); w.y += (wy - w.y) * Math.min(1, dt * 2.5); }
    this.wing = this.wing.filter((w) => !(w.leave && w.y > H + 60 * u));

    // 旗舰开火：机炮（火力等级随近 10 秒主动买入强度）
    const lvl = 1 + (act.blue > 0.25) + (act.blue > 0.7) + (act.blue > 1.3) + (this.surge === 'blue');
    this.fireCd -= dt;
    if (this.fireCd <= 0) {
      this.fireCd = act.blue > 0.03 || this.burst ? 1 / (5 + 7 * Math.min(1.5, act.blue)) : 0.34;
      if (this.burst) this.burst--;
      const a = this.art.player, k = this._pk(), streams = [[2, 0], [2, 0.06], [3, 0.08], [4, 0.09], [5, 0.1]][lvl - 1];
      for (const [i, g] of a.guns.slice(0, 2).entries()) this.PB.push({ kind: 'vul', x: p.x + (g[0] - a.w / 2) * k, y: p.y + (g[1] - a.h / 2) * k, vx: 0, vy: -900 * u, dmg: 1 });
      const n = streams[0] - 2, sp = streams[1];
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
      if (e.kind === 'small') {
        if (e.path === 'dive') { e.y += e.vy * dt; e.x = e.x0 + Math.sin(e.t * 1.6 + e.ph) * e.amp; }
        else if (e.path === 'swoop') { e.y += e.vy * dt * (e.y > H * 0.45 ? 0.6 : 1); e.x += e.side * Math.max(0, (e.y - H * 0.25) / H) * 260 * u * dt; }
        else { e.y += e.vy * dt; e.x += e.drift * dt; }
        e.rot = Math.PI + (e.path === 'swoop' ? -e.side * clamp((e.y - H * 0.25) / H, 0, 0.6) : Math.cos(e.t * 1.6 + e.ph) * 0.25 * (e.amp / (90 * u)));
        if ((e.fireCd -= dt) <= 0) { e.fireCd = rand(1.6, 3.2) / (0.4 + act.red); if (e.y > 20 && e.y < p.y - 120 * u) this._aim(e.x, e.y + 10 * u, 200 * u); }
      } else {
        const leaving = e.t > e.stay; e.y += ((leaving ? -300 * u : e.ty) - e.y) * Math.min(1, dt * (leaving ? 0.5 : 0.9));
        e.x = e.x0 + Math.sin(e.t * (e.kind === 'boss' ? 0.35 : 0.6) + e.ph) * (e.kind === 'boss' ? W * 0.18 : 80 * u);
        e.x0 = clamp(e.x0, e.w * 0.5, W - e.w * 0.5); e.rot = Math.PI + Math.cos(e.t * 0.6 + e.ph) * 0.06;
        if ((e.fireCd -= dt) <= 0 && e.y > 0) {
          const r = 0.5 + act.red;
          if (e.kind === 'mid') { e.fireCd = rand(1.4, 2.4) / r; for (let i = 0; i < 2; i++) { const [gx, gy] = this._gunPos(e, i); this._aim(gx, gy, 210 * u, 3, 0.14); } }
          else if (e.kind === 'heavy') { e.fireCd = rand(2.2, 3.2) / r; const [gx, gy] = this._gunPos(e, 0); this._ringShot(gx, gy, 14, 170 * u, e.t); this.onCast && this.onCast('red', 'heavy', true); }
          else { e.fireCd = rand(0.7, 1.1) / r; e.pat = (e.pat || 0) + 1; const [cx, cy] = [e.x, e.y + 10 * u];
            if (e.pat % 3 === 0) this._ringShot(cx, cy, 22, 160 * u, e.t * 0.7, true); else for (let i = 0; i < 4; i++) { const [gx, gy] = this._gunPos(e, (e.pat * 2 + i) % 8); this._aim(gx, gy, 230 * u, 3, 0.12); } }
        }
        if (leaving && e.y < -200 * u) e.gone = true;
      }
      if (e.y > H + 80 * u || e.x < -120 * u || e.x > W + 120 * u) e.gone = true;
    }
    // 卖墙战舰的炮塔开火
    for (const V of this.WV.values()) if (V.side === 'red' && V.st === 'up' && V.a > 0.8 && (V.fireCd = (V.fireCd ?? 1) - dt) <= 0) {
      V.fireCd = rand(1.2, 2.2) / (0.6 + act.red) / V.tier; const a = this.art.ship, k = V.sc * SHIP_W * u / a.w, g = a.guns[(Math.random() * 4) | 0];
      this._aim(V.x - (g[0] - a.w / 2) * k, V.y - (g[1] - a.h / 2) * k, 200 * u, V.tier, 0.15, true);
    }
    // 我方子弹 / 导弹 / 激光 / 炸弹 → 命中判定
    for (const b of this.PB) {
      if (b.delay > 0) { b.delay -= dt; continue; }
      if (b.kind === 'mis') {
        b.life -= dt; let tg = null, bd = 1e9; for (const e of this.E) if (e.hp > 0 && e.y > 0) { const d = Math.hypot(e.x - b.x, e.y - b.y); if (d < bd) { bd = d; tg = e; } }
        const ang = tg ? Math.atan2(tg.y - b.y, tg.x - b.x) : -Math.PI / 2, sp = 620 * u, ax = Math.cos(ang) * sp - b.vx, ay = Math.sin(ang) * sp - b.vy;
        b.vx += ax * Math.min(1, dt * 3.5); b.vy += ay * Math.min(1, dt * 3.5); if (Math.random() < 0.6) this._part(b.x, b.y, 0, 0, 0.5, rand(8, 14) * u, this.tx.smoke, 1.2, true);
      }
      b.x += b.vx * dt; b.y += b.vy * dt;
      for (const e of this.E) if (e.hp > 0 && Math.abs(e.x - b.x) < e.r && Math.abs(e.y - b.y) < e.r * 0.9) { e.hp -= b.dmg; e.flash = 1; b.dead = true; this._part(b.x, b.y, rand(-30, 30) * u, rand(-30, 30) * u, 0.15, (b.kind === 'mis' ? 30 : 12) * u, this.tx.fire); if (b.kind === 'mis') this._explode(b.x, b.y, 0.6); break; }
      if (!b.dead) for (const V of this.WV.values()) if (V.side === 'red' && V.st === 'up' && Math.abs(V.x - b.x) < SHIP_W * 0.4 * u * V.sc && Math.abs(V.y - b.y) < SHIP_HH * u * V.sc) { b.dead = true; V.hit = 1; if (Math.random() < 0.5) this._part(b.x, b.y, rand(-60, 60) * u, rand(-20, 40) * u, 0.18, 14 * u, this.tx.fire); break; }
      if (b.y < -40 || b.x < -40 || b.x > W + 40 || b.y > H + 40 || b.life <= 0) b.dead = true;
    }
    this.PB = this.PB.filter((b) => !b.dead);
    for (const bm of this.beams) {
      bm.t += dt; const bx = p.x, top = 0;
      for (const e of this.E) if (e.hp > 0 && e.y < p.y && Math.abs(e.x - bx) < e.r + bm.w / 2) { e.hp -= 60 * dt; e.flash = 1; if (Math.random() < 0.5) this._part(e.x + rand(-10, 10) * u, e.y + e.r * 0.6, rand(-90, 90) * u, rand(-60, 20) * u, 0.25, rand(10, 22) * u, this.tx.white); }
      for (const V of this.WV.values()) if (V.side === 'red' && V.st === 'up' && Math.abs(V.x - bx) < SHIP_W * 0.4 * u * V.sc + bm.w / 2) { V.hit = 1; if (Math.random() < 0.4) this._part(V.x + rand(-20, 20) * u, V.y + SHIP_HH * 0.9 * u * V.sc, rand(-90, 90) * u, rand(-60, 20) * u, 0.25, rand(10, 22) * u, this.tx.white); }
      for (const b of this.EB) if (Math.abs(b.x - bx) < bm.w && b.y < p.y) b.dead = true;
      bm.top = top;
    }
    this.beams = this.beams.filter((b) => b.t < b.dur);
    for (const R of this.rings) {
      R.t += dt; R.r = R.t * 1100 * u;
      for (const e of this.E) if (e.hp > 0 && !R.hitIds.has(e) && Math.hypot(e.x - R.x, e.y - R.y) < R.r) { R.hitIds.add(e); e.hp -= e.kind === 'boss' ? 160 : 999; e.flash = 1; }
    }
    this.rings = this.rings.filter((r) => r.t < 1.4);
    // 击落
    for (const e of this.E) if (e.hp <= 0 && !e.gone) {
      e.gone = true; const K = KIND[e.kind]; this._explode(e.x, e.y, K.boom);
      if (e.kind !== 'small') { for (let i = 0; i < (e.kind === 'boss' ? 10 : 3); i++) this.delay.push({ t: 0.1 + i * 0.12, fn: () => this._explode(e.x + rand(-1, 1) * e.w * 0.4, e.y + rand(-1, 1) * e.w * 0.25, K.boom * 0.6) }); this.onBoom && this.onBoom('red', K.boom * 1.4); }
      else if (Math.random() < 0.35) this.onBoom && this.onBoom('red', 1);
      if (e.kind === 'boss') { this.flash = 0.7; this.flashCol = 0xffe0a0; this.shake = 16; }
    }
    this.E = this.E.filter((e) => !e.gone);
    // 敌方子弹 → 撞上旗舰的护盾
    const pr = 70 * u;
    for (const b of this.EB) {
      b.x += b.vx * dt; b.y += b.vy * dt;
      const dx = b.x - p.x, dy = (b.y - p.y) * 1.3;
      if (dx * dx + dy * dy < pr * pr) { b.dead = true; p.hit = 1; this.shieldA = 1; this._part(b.x, b.y, rand(-60, 60) * u, rand(-60, 60) * u, 0.25, rand(14, 24) * u, this.tx.blue); continue; }
      for (const w of this.wing) if (Math.abs(b.x - w.x) < 18 * u && Math.abs(b.y - w.y) < 18 * u) { b.dead = true; this._part(b.x, b.y, 0, 0, 0.2, 14 * u, this.tx.blue); }
      if (b.y > H + 30 || b.y < -60 || b.x < -30 || b.x > W + 30) b.dead = true;
    }
    this.EB = this.EB.filter((b) => !b.dead);
    // 粒子
    for (const arr of [this.FX, this.SM]) for (const s of arr) { s.life -= dt; s.x += s.vx * dt; s.y += s.vy * dt + (arr === this.SM ? spd * 0.6 * dt : 0); s.vx *= 1 - dt * 1.5; s.vy *= 1 - dt * 1.5; }
    this.FX = this.FX.filter((s) => s.life > 0); this.SM = this.SM.filter((s) => s.life > 0);
    // 战损：多军弱势时旗舰冒烟
    if (this.front < 0.3 && Math.random() < (0.3 - this.front) * 6 * dt * 10) { const a = this.art.player, k = this._pk(), g = a.nozzles[(Math.random() * 2) | 0]; this._part(p.x + (g[0] - a.w / 2) * k * 0.6, p.y + (g[1] - a.h / 2) * k * 0.4, rand(-10, 10) * u, rand(40, 80) * u, rand(0.8, 1.4), rand(14, 26) * u, this.tx.smoke, 1.2, true); }
    // 天气：暴风雨的闪电
    if (this.wxv.storm > 0.45 && (this.lightCd -= dt) <= 0) { this.lightCd = rand(3, 9) / this.wxv.storm; this.flash = Math.max(this.flash, 0.45); this.flashCol = 0xdde8ff; this.onWeather && this.onWeather('thunder', rand(0.2, 1.2)); }
    this.flash = Math.max(0, this.flash - dt * 1.6); this.shake = Math.max(0, this.shake - dt * 18); this.warnT = Math.max(0, this.warnT - dt);
    this._updWalls(dt);
  }
  // 盘口城墙 → 卖墙 = 上方悬停的空中战舰；买墙 = 旗舰下方的能量护盾带。都画在同一根价格轴上（离现价越近越靠近旗舰）
  _updWalls(dt) {
    const { u, W, H } = this, shown = new Map();
    for (const side of ['red', 'blue']) for (const w of this.walls.filter((w) => w.side === side && w.st === 'up').sort((a, b) => b.usd - a.usd).slice(0, 2)) shown.set(w.id, w);
    for (const V of this.WV.values()) if (V.st === 'up' && !shown.has(V.id)) { V.st = 'gone'; V.t0 = this.t; }
    for (const w of shown.values()) {
      let V = this.WV.get(w.id);
      if (!V) {
        let x = W / 2;
        if (w.side === 'red') { // 新战舰放在离现有战舰最远的槽位，避免叠在一起
          const occ = [...this.WV.values()].filter((o) => o.side === 'red' && (o.st === 'up' || o.a > 0.05)).map((o) => o.x);
          let best = -1; for (const f of W < 600 ? [0.27, 0.73] : [0.22, 0.4, 0.6, 0.78]) { const sx = f * W, d = occ.length ? Math.min(...occ.map((o) => Math.abs(o - sx))) : rand(0, 100); if (d > best) { best = d; x = sx; } }
        }
        V = { id: w.id, side: w.side, st: 'up', a: 0, t0: this.t, hit: 0, x, y: w.side === 'red' ? -200 * u : H + 40 };
        this.WV.set(w.id, V);
      }
      Object.assign(V, { tier: w.tier, dmg: w.dmg, usd: w.usd, px: w.px, hot: w.hot, sc: [0.85, 1, 1.25][w.tier - 1] || 1 });
    }
    for (const V of this.WV.values()) {
      V.hit = Math.max(0, V.hit - dt * 4);
      if (V.st === 'up') {
        V.a = Math.min(1, V.a + dt * 0.8);
        const py = V.px ? this._yOf(V.px) : 0;
        const ty = V.side === 'red' ? clamp(py, (SHIP_HH + 10) * u * V.sc, this.player.y - (SHIP_HH + 90) * u * V.sc) : clamp(py, this.player.y + 90 * u, H - 14 * u);
        V.y += (ty - V.y) * Math.min(1, dt * (V.side === 'red' ? 0.7 : 1.5));
        if (V.side === 'red' && V.dmg > 0.15 && Math.random() < V.dmg * dt * 8) this._part(V.x + rand(-0.3, 0.3) * SHIP_W * u * V.sc, V.y + rand(-0.7, 0.7) * SHIP_HH * u * V.sc, 0, rand(20, 50) * u, rand(0.8, 1.6), rand(16, 30) * u, this.tx.smoke, 1, true);
      } else if (V.st === 'pulled' || V.st === 'gone') { V.a = Math.max(0, V.a - dt * 0.9); if (V.side === 'red') V.y -= 160 * u * dt; }
      else if (V.st === 'eaten') V.a = Math.max(0, V.a - dt * (V.side === 'red' ? 0.75 : 3));
      if (V.st !== 'up' && V.a <= 0) this.WV.delete(V.id);
    }
  }

  render() {
    const { W, H, u, P, pl, tx } = this, p = this.player, night = this._night();
    const sx = this.shake ? rand(-1, 1) * this.shake : 0, sy = this.shake ? rand(-1, 1) * this.shake : 0; this.world.position.set(sx, sy);
    for (const k in pl) pl[k].begin();
    const tone = this.wxv.tone || 0, seaT = mixNum(mixNum(0xffffff, tone >= 0 ? 0xd8fff0 : 0xe8d8e8, Math.abs(tone) * 0.6), 0x4a5a90, night * 0.75), planeT = mixNum(0xffffff, 0x9aa8d0, night * 0.6);
    // 海面
    const S = 512, off = this.scroll % S;
    for (let y = off - S; y < H + S; y += S) for (let x = -20; x < W + S; x += S) { const s = pl.ocean.get(); s.anchor.set(0); s.position.set(x, y); s.tint = seaT; }
    for (const s of this.isl) { const o = pl.isl.get(tx.isl[s.i]); o.position.set(s.x, s.y); o.scale.set(s.sc); o.rotation = s.rot; o.tint = seaT; }
    for (const c of this.clouds) { const o = (c.hi ? pl.cloudHi : pl.cloudLo).get(tx.cloud[c.i]); o.position.set(c.x, c.y); o.scale.set(c.sc); o.alpha = (c.hi ? 0.35 : 0.55) * (1 - night * 0.5); o.tint = planeT; }
    const shadow = (tex, x, y, w, rot, k = 0.62) => { const o = pl.shadow.get(tex); o.position.set(x + 34 * u * k, y + 70 * u * k); o.scale.set(w / tex.width * 0.7); o.rotation = rot; o.tint = 0x000000; o.alpha = 0.28; };
    // 买墙：能量护盾带
    for (const V of this.WV.values()) if (V.side === 'blue') {
      const b = pl.band.get(); b.position.set(W / 2, V.y); b.width = W; b.height = (14 + V.tier * 10) * u * (1 + V.hit * 0.3); b.alpha = V.a * (0.55 + 0.25 * Math.sin(this.t * 3) + (V.hot ? 0.3 : 0)) * (1 - V.dmg * 0.4);
      for (let i = 0; i < 6; i++) { const g = pl.bandFx.get(); g.position.set(((this.t * 60 * u + i * W / 6) % W), V.y); g.scale.set((30 + V.tier * 10) * u / 32); g.alpha = V.a * 0.5; }
    }
    // 卖墙：空中战舰
    for (const V of this.WV.values()) if (V.side === 'red') {
      const a = this.art.ship, w = SHIP_W * u * V.sc; shadow(a.tex, V.x, V.y, w, Math.PI);
      const o = pl.ships.get(a.tex); o.position.set(V.x, V.y); o.scale.set(w / a.w); o.rotation = Math.PI; o.alpha = V.a; o.tint = V.hit > 0.3 && Math.floor(this.t * 30) % 2 ? 0xffb0a0 : planeT;
      for (const s of [-1, 1]) for (const dy of [-0.15, 0.13]) { const f = pl.shipFx.get(); f.position.set(V.x + s * 86 * w / a.w, V.y + dy * w * a.h / a.w - 40 * w / a.w); f.scale.set((0.5 + 0.1 * Math.sin(this.t * 20 + s)) * w / SHIP_W); f.alpha = V.a * 0.7; }
    }
    // 敌机
    for (const e of this.E) {
      const a = this.art[e.kind]; shadow(a.tex, e.x, e.y, e.w, e.rot);
      if (a.nozzles) for (const n of a.nozzles) { const k = e.w / a.w, f = pl.enemyFx.get(tx.fire); f.position.set(e.x - (n[0] - a.w / 2) * k, e.y - (n[1] - a.h / 2) * k - 6 * u); f.scale.set((0.35 + 0.08 * Math.sin(this.t * 30 + n[0])) * e.w / 60); f.alpha = 0.85; }
      const o = pl.enemy.get(a.tex); o.position.set(e.x, e.y); o.scale.set(e.w / a.w); o.rotation = e.rot; o.tint = e.flash > 0.5 ? 0xffd0c0 : planeT;
      if (e.kind === 'boss') { const g = pl.enemyFx.get(tx.red); g.position.set(e.x, e.y - (a.core[1] - a.h / 2) * e.w / a.w); g.scale.set(e.w / 160 * (1 + 0.15 * Math.sin(this.t * 6))); g.alpha = 0.8; }
      if (e.kind !== 'small' && e.hp < e.max) { const bar = pl.enemyFx.get(P.Texture.WHITE); bar.anchor.set(0, 0.5); bar.position.set(e.x - e.w * 0.4, e.y - e.w * 0.42); bar.width = e.w * 0.8 * (e.hp / e.max); bar.height = 3 * u; bar.tint = 0xff5040; bar.alpha = 0.8; }
    }
    // 旗舰 + 僚机
    if (p) {
      const a = this.art.player, k = this._pk(), w = 200 * u; shadow(a.tex, p.x, p.y, w, 0, 1);
      for (const w2 of this.wing) shadow(this.art.wing.tex, w2.x, w2.y, 60 * u, 0, 0.8);
      for (const n of a.nozzles) { const f = pl.playerFx.get(); f.anchor.set(0.5, 0.15); f.position.set(p.x + (n[0] - a.w / 2) * k * (1 - Math.abs(p.bank) * 0.2), p.y + (n[1] - a.h / 2) * k); f.scale.set(0.9 * u * (n[0] === a.w / 2 ? 0.6 : 1), (1.1 + 0.25 * Math.sin(this.t * 40 + n[0]) + 0.3 * Math.min(1, this.activity.blue)) * u * (1 + Math.max(0, p.adv) * 0.9 - Math.max(0, -p.adv) * 0.45)); } // 前进时加力燃烧、尾焰拉长；后退时收油门
      if (this.front > 0.72) { const g = pl.playerFx.get(tx.fire); g.position.set(p.x, p.y); g.scale.set(w / 40 * (1 + 0.05 * Math.sin(this.t * 4))); g.alpha = (this.front - 0.72) * 1.4; g.tint = 0xffd070; }
      const o = pl.player.get(a.tex); o.position.set(p.x, p.y); o.scale.set(k * (1 - Math.abs(p.bank) * 0.18), k); o.tint = p.hit > 0.6 && Math.floor(this.t * 30) % 2 ? 0xd0e8ff : planeT;
      for (const w2 of this.wing) { const f = pl.playerFx.get(); f.anchor.set(0.5, 0.15); f.position.set(w2.x, w2.y + 28 * u); f.scale.set(0.45 * u, 0.6 * u); const o2 = pl.player.get(this.art.wing.tex); o2.position.set(w2.x, w2.y); o2.scale.set(60 * u / this.art.wing.w); o2.tint = planeT; }
      if (this.shieldA > 0) { const s = pl.playerFx.get(tx.shield); s.anchor.set(0.5); s.position.set(p.x, p.y); s.scale.set(w * 1.05 / 256, w * 0.85 / 256); s.alpha = this.shieldA * 0.9; }
    }
    // 我方弹药
    for (const b of this.PB) {
      if (b.delay > 0) continue;
      if (b.kind === 'mis') { const o = pl.mis.get(); o.position.set(b.x, b.y); o.rotation = Math.atan2(b.vy, b.vx) + Math.PI / 2; o.scale.set(u * 1.1); const f = pl.fx.get(tx.fire); f.position.set(b.x - b.vx * 0.02, b.y - b.vy * 0.02); f.scale.set(0.3 * u); }
      else if (b.kind === 'pb') { const o = pl.pbul.get(tx.pb); o.position.set(b.x, b.y); o.scale.set(0.55 * u); }
      else { const o = pl.pbul.get(); o.anchor.set(0.5, 0); o.position.set(b.x, b.y); o.scale.set(u * 0.9); }
    }
    for (const bm of this.beams) {
      const k = Math.min(1, bm.t / 0.08) * Math.min(1, (bm.dur - bm.t) / 0.25), o = pl.beam.get(); o.anchor.set(0.5, 1); o.position.set(p.x, p.y - 80 * u); o.width = bm.w * (1 + 0.15 * Math.sin(this.t * 50)) * k; o.height = p.y;
      const g = pl.fx.get(tx.white); g.position.set(p.x, p.y - 80 * u); g.scale.set(bm.w / 20 * k);
    }
    for (const R of this.rings) { const o = pl.fx.get(tx.ring); o.position.set(R.x, R.y); o.scale.set(R.r / 110); o.alpha = Math.max(0, 1 - R.t / 1.4); o.tint = 0xfff4d0; }
    // 爆炸 / 烟
    for (const s of this.FX) { const k = s.life / s.max, o = pl.fx.get(s.tex); o.position.set(s.x, s.y); o.scale.set(s.size * (1 + s.grow * (1 - k)) / 64); o.alpha = Math.min(1, k * 1.6); }
    for (const s of this.SM) { const k = s.life / s.max, o = pl.smoke.get(s.tex); o.position.set(s.x, s.y); o.scale.set(s.size * (1 + s.grow * (1 - k)) / 64); o.alpha = k * 0.85; }
    // 敌方子弹（画在最上层，便于看清弹幕）
    for (const b of this.EB) { const o = pl.ebul.get(b.big ? tx.ebBig : tx.eb); o.position.set(b.x, b.y); o.scale.set((b.big ? 0.85 : 0.6) * u * (1 + 0.12 * Math.sin(this.t * 20 + b.x))); }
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
      const y = V.side === 'red' ? V.y + (SHIP_HH + 28) * this.u * V.sc : V.y - 22 * this.u, x = V.side === 'red' ? V.x : this.W * 0.18;
      d.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      d.textContent = `${tr(V.side === 'red' ? 'airAsk' : 'airBid')} ${fmtM(V.usd)} @ ${fmtPx(V.px)}`;
    });
  }
}
