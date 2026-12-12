// 空战版 · 组件化飞机生成器：一架飞机 = 机身 + 主翼 + 尾翼 + 发动机 + 座舱 + 武器 + 涂装，各部件按「挂点」拼装，配色从调色板里选。
// 同一个种子永远拼出同一架飞机；换种子就是新飞机。部件数（占位版）：机身 10 × 主翼 10 × 尾翼 7 × 发动机 6 × 座舱 5 × 武器 6 × 涂装 4 × 配色 8，
// 再加上翼展 / 弦长 / 机身粗细的连续缩放，组合数在百万级。Boss 由核心舰体 + 1～3 节装甲翼段 + 发动机组 + 可单独击毁的炮塔组成。
// 现在每个部件都是程序绘制的占位图；手绘部件到位后，只需把 FUSE / WINGS / … 里的 draw 换成贴图（挂点约定见素材规范文档）。
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function mk(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }

// ---------- 种子随机数 ----------
export function hash32(s) { let h = 2166136261 >>> 0; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.range = (x, y) => x + r() * (y - x); r.int = (x, y) => x + Math.floor(r() * (y - x + 1));
  r.pick = (arr) => arr[Math.floor(r() * arr.length)]; r.chance = (p) => r() < p;
  return r;
}

// ---------- 敌方调色板：hull 机体金属三色（暗 / 中 / 亮），paint 涂装色，canopy 座舱，glow 发光，mark 标记 ----------
export const PAL = [
  { id: 'crimson', hull: ['#15171c', '#3f4550', '#a0a9b8'], paint: ['#4a0a0a', '#a81f19', '#ff6b47'], canopy: '#ffb347', glow: '#ff3b2a', mark: '#ffcc33' },
  { id: 'desert', hull: ['#3a3022', '#8a7650', '#dccb9e'], paint: ['#5a1a0a', '#b2401c', '#f08a4a'], canopy: '#ffd27a', glow: '#ff6a1a', mark: '#222' },
  { id: 'ash', hull: ['#101114', '#2d3139', '#6d7482'], paint: ['#5a2a00', '#c26a12', '#ffb04a'], canopy: '#ffcf6a', glow: '#ff8a1a', mark: '#ff5a3a' },
  { id: 'olive', hull: ['#1b2014', '#4b5636', '#a0ab80'], paint: ['#4a0e0e', '#9a1c1c', '#e85a4a'], canopy: '#ffc061', glow: '#ff4030', mark: '#f0e0a0' },
  { id: 'violet', hull: ['#120e18', '#3a2f4a', '#8e7eac'], paint: ['#3a0820', '#9a1650', '#ff5aa0'], canopy: '#ff8adf', glow: '#ff2a8a', mark: '#ffd0f0' },
  { id: 'snow', hull: ['#5a6070', '#b8c0cc', '#f2f5fa'], paint: ['#5a0a0a', '#c0201a', '#ff6a5a'], canopy: '#ff9a4a', glow: '#ff3a2a', mark: '#202020' },
  { id: 'navy', hull: ['#0c1220', '#2a3550', '#7a88a8'], paint: ['#40060a', '#a0101a', '#ff4a50'], canopy: '#ffb060', glow: '#ff2a3a', mark: '#ffd04a' },
  { id: 'rust', hull: ['#24140c', '#6a3a22', '#c48464'], paint: ['#1a1a1a', '#3a3a3a', '#8a8a8a'], canopy: '#ffd080', glow: '#ff7a2a', mark: '#ffe0a0' },
];

// ---------- 绘制小工具 ----------
const bb = (pts) => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, y] of pts) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; } return [a, b, c, d]; };
const mir = (pts) => pts.map(([x, y]) => [-x, y]);
function path(x, pts) { x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]); x.closePath(); }
function fillPoly(x, pts, cols, dir = 'h', line = 'rgba(5,8,14,0.85)', lw = 1.6) {
  const [x0, y0, x1, y1] = bb(pts);
  let g;
  if (dir === 'h') { g = x.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, cols[0]); g.addColorStop(0.3, cols[1]); g.addColorStop(0.48, cols[2]); g.addColorStop(0.7, cols[1]); g.addColorStop(1, cols[0]); }
  else { g = x.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, cols[2]); g.addColorStop(0.35, cols[1]); g.addColorStop(1, cols[0]); } // 'v'：前缘亮、后缘暗（左上打光）
  path(x, pts); x.fillStyle = g; x.fill(); if (line) { x.strokeStyle = line; x.lineWidth = lw; x.stroke(); }
}
function oval(x, cx, cy, rx, ry, fill, line) { x.beginPath(); x.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, TAU); x.fillStyle = fill; x.fill(); if (line) { x.strokeStyle = line; x.lineWidth = 1.4; x.stroke(); } }
function nozzle(x, cx, cy, r, glow) { oval(x, cx, cy, r, r * 0.55, '#16171c', 'rgba(0,0,0,0.9)'); oval(x, cx, cy, r * 0.6, r * 0.3, glow); }
function canopy(x, cx, cy, rx, ry, tint) {
  const g = x.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry); g.addColorStop(0, '#f4fdff'); g.addColorStop(0.3, tint); g.addColorStop(1, '#100810');
  oval(x, cx, cy, rx, ry, g, 'rgba(0,0,0,0.8)');
}
function pod(x, cx, y0, w, h, cols) { const g = x.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0); g.addColorStop(0, cols[0]); g.addColorStop(0.45, cols[2]); g.addColorStop(1, cols[0]); x.beginPath(); x.roundRect(cx - w / 2, y0, w, h, w * 0.45); x.fillStyle = g; x.fill(); x.strokeStyle = 'rgba(5,8,14,0.85)'; x.lineWidth = 1.4; x.stroke(); }
function glowDot(x, cx, cy, r, col) { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, '#fff'); g.addColorStop(0.3, col); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(cx - r, cy - r, r * 2, r * 2); }

// 「画布规划」：先登记每个部件的轮廓点算出总包围盒，再一次性画到刚好大小的画布上
class Plan {
  constructor() { this.ops = []; this.b = [1e9, 1e9, -1e9, -1e9]; }
  add(pts, fn) { const b = this.b, q = bb(pts); b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]); this.ops.push(fn); }
  render(pad = 4) {
    const [x0, y0, x1, y1] = this.b, w = Math.ceil(x1 - x0 + pad * 2), h = Math.ceil(y1 - y0 + pad * 2), c = mk(w, h), x = c.getContext('2d'), ox = pad - x0, oy = pad - y0;
    x.translate(ox, oy); x.lineJoin = 'round'; for (const f of this.ops) f(x); return { c, ox, oy, w: c.width, h: c.height };
  }
}

// ---------- 部件库（占位版）。坐标单位 = 机身长度 L；机头朝上（y 负）；半边部件只画右半，左边镜像 ----------
// 机身：轮廓 p = [[y, 半宽]...]（机头 → 机尾）；wing = 主翼挂点 y，ck = 座舱 y，tail = 尾翼挂点 y
export const FUSE = [
  { id: 'F01 标枪', p: [[-0.5, 0], [-0.42, 0.03], [-0.25, 0.06], [0, 0.07], [0.3, 0.065], [0.45, 0.05], [0.5, 0.035]], wing: 0.04, ck: -0.27, tail: 0.42 },
  { id: 'F02 长针', p: [[-0.5, 0], [-0.35, 0.025], [-0.2, 0.05], [0.1, 0.065], [0.4, 0.06], [0.5, 0.04]], wing: 0.1, ck: -0.18, tail: 0.43 },
  { id: 'F03 重装', p: [[-0.5, 0], [-0.44, 0.05], [-0.3, 0.09], [0, 0.1], [0.35, 0.09], [0.5, 0.06]], wing: 0.02, ck: -0.3, tail: 0.4 },
  { id: 'F04 升力体', p: [[-0.5, 0], [-0.4, 0.04], [-0.15, 0.1], [0.1, 0.14], [0.35, 0.1], [0.5, 0.05]], wing: 0.08, ck: -0.28, tail: 0.42 },
  { id: 'F05 双进气', p: [[-0.5, 0], [-0.4, 0.04], [-0.25, 0.06], [-0.2, 0.095], [0.3, 0.095], [0.45, 0.07], [0.5, 0.05]], wing: 0.05, ck: -0.32, tail: 0.42 },
  { id: 'F06 鲨鱼', p: [[-0.5, 0], [-0.46, 0.035], [-0.3, 0.075], [-0.05, 0.08], [0.25, 0.06], [0.5, 0.03]], wing: 0, ck: -0.3, tail: 0.4 },
  { id: 'F07 子弹', p: [[-0.5, 0], [-0.38, 0.07], [-0.2, 0.1], [0.3, 0.1], [0.5, 0.08]], wing: 0.06, ck: -0.26, tail: 0.42 },
  { id: 'F08 六角装甲', p: [[-0.5, 0], [-0.42, 0.06], [-0.3, 0.06], [-0.25, 0.1], [0.3, 0.1], [0.38, 0.07], [0.5, 0.07]], wing: 0.04, ck: -0.36, tail: 0.43 },
  { id: 'F09 梭形', p: [[-0.5, 0], [-0.3, 0.06], [0, 0.08], [0.3, 0.06], [0.5, 0.012]], wing: 0.02, ck: -0.24, tail: 0.36 },
  { id: 'F10 锤头', p: [[-0.5, 0], [-0.49, 0.06], [-0.43, 0.07], [-0.36, 0.04], [-0.2, 0.06], [0.2, 0.07], [0.5, 0.045]], wing: 0.06, ck: -0.22, tail: 0.42 },
];
// 主翼（右半，翼根 x=0 对齐机身中线、y 相对主翼挂点）；pyl = 挂架位置（[展向比例, y]），tip = 翼尖
export const WINGS = [
  { id: 'W01 三角', p: [[0, -0.18], [0.45, 0.18], [0.45, 0.22], [0, 0.22]], pyl: [[0.45, 0.1], [0.72, 0.17]], tip: [0.45, 0.2] },
  { id: 'W02 后掠', p: [[0, -0.08], [0.5, 0.12], [0.52, 0.2], [0.45, 0.2], [0, 0.12]], pyl: [[0.4, 0.07], [0.7, 0.14]], tip: [0.51, 0.17] },
  { id: 'W03 平直', p: [[0, -0.06], [0.55, -0.04], [0.56, 0.06], [0, 0.08]], pyl: [[0.4, 0.01], [0.7, 0.01]], tip: [0.56, 0.01] },
  { id: 'W04 前掠', p: [[0, -0.02], [0.45, -0.14], [0.5, -0.08], [0.05, 0.12], [0, 0.12]], pyl: [[0.4, 0], [0.65, -0.06]], tip: [0.48, -0.11] },
  { id: 'W05 双三角', p: [[0, -0.25], [0.18, 0], [0.48, 0.14], [0.5, 0.2], [0, 0.2]], pyl: [[0.45, 0.12], [0.75, 0.16]], tip: [0.49, 0.17] },
  { id: 'W06 鸥翼', p: [[0, -0.05], [0.25, 0], [0.5, 0.15], [0.48, 0.2], [0.22, 0.08], [0, 0.1]], pyl: [[0.4, 0.05], [0.7, 0.12]], tip: [0.49, 0.17] },
  { id: 'W07 短粗', p: [[0, -0.14], [0.3, -0.06], [0.32, 0.14], [0, 0.16]], pyl: [[0.5, 0.02], [0.85, 0.04]], tip: [0.31, 0.04] },
  { id: 'W08 翼尖垂尾', p: [[0, -0.3], [0.12, -0.05], [0.42, 0.15], [0.42, 0.2], [0, 0.2]], pyl: [[0.5, 0.1], [0.8, 0.16]], tip: [0.42, 0.17], fin: 1 },
  { id: 'W09 梯形吊舱', p: [[0, -0.1], [0.42, 0], [0.42, 0.1], [0, 0.14]], pyl: [[0.45, 0.02], [0.75, 0.04]], tip: [0.42, 0.05], tipPod: 1 },
  { id: 'W10 镰刀', p: [[0, -0.04], [0.3, -0.02], [0.55, 0.25], [0.38, 0.18], [0.2, 0.2], [0, 0.14]], pyl: [[0.4, 0.05], [0.7, 0.14]], tip: [0.55, 0.24] },
];
// 尾翼（右半，根部对齐中线、y 相对尾翼挂点）；fin = 俯视看到的垂尾（细条）
export const TAILS = [
  { id: 'T01 后掠平尾', p: [[0, -0.04], [0.18, 0.04], [0.18, 0.07], [0, 0.07]] },
  { id: 'T02 三角平尾', p: [[0, -0.08], [0.16, 0.06], [0, 0.06]] },
  { id: 'T03 平直平尾', p: [[0, -0.03], [0.2, -0.02], [0.2, 0.03], [0, 0.04]] },
  { id: 'T04 V 尾', p: [[0, -0.02], [0.16, -0.1], [0.18, -0.08], [0.02, 0.05]] },
  { id: 'T05 双垂尾', p: [[0, -0.03], [0.15, 0.03], [0.15, 0.06], [0, 0.06]], fin: [0.06, -0.08, 0.075] },
  { id: 'T06 无尾', p: null },
  { id: 'T07 宽平尾', p: [[0, -0.06], [0.26, 0], [0.27, 0.05], [0, 0.06]], fin: [0.04, -0.1, 0.06] },
];
export const ENGINES = ['E01 单喷口', 'E02 双喷口', 'E03 翼下双吊舱', 'E04 翼下四吊舱', 'E05 机身侧短舱', 'E06 环形尾推'];
export const COCKPITS = ['C01 气泡', 'C02 长座舱', 'C03 串列双座', 'C04 窄缝', 'C05 无人眼'];
export const WEAPONS = ['G01 机头炮', 'G02 翼尖炮', 'G03 导弹挂架', 'G04 双管机炮', 'G05 背部炮塔', 'G06 翼上炮塔'];
export const DECALS = ['D01 无', 'D02 翼面条纹', 'D03 徽记', 'D04 机身条带'];
// 炮塔：单管 / 双管 / 四联高炮 / 导弹箱 / 重炮 / 激光
export const TURRETS = ['单管炮塔', '双管炮塔', '四联高炮', '导弹发射箱', '重炮', '激光炮'];

// 机型等级：机身长度（贴图像素）、机身粗细、翼展倍率、可用的发动机 / 武器
const CLS = {
  small: { L: 104, wk: 1, span: 1, eng: [0, 1, 2], wpn: [0, 1, 2, 3] },
  mid: { L: 160, wk: 1.35, span: 1.05, eng: [1, 2, 4], wpn: [4, 5] },
  heavy: { L: 250, wk: 1.15, span: 1.35, eng: [3, 4], wpn: [4, 5] },
};
function hwAt(F, t) { const p = F.p; if (t <= p[0][0]) return p[0][1]; for (let i = 1; i < p.length; i++) if (t <= p[i][0]) { const [y0, w0] = p[i - 1], [y1, w1] = p[i]; return w0 + (w1 - w0) * (t - y0) / (y1 - y0); } return p[p.length - 1][1]; }

// ---------- 组装一架飞机 ----------
// 返回 { c 画布, w, h, guns 炮口, nozzles 喷口, turrets 炮塔挂点 [{x,y,type,r}], r 碰撞半径, parts 部件名 } —— 坐标都是画布像素，机头朝上
export function buildAircraft(kind, seed, opt) {
  if (KIT && !(opt && opt.proc)) return kitAircraft(kind, seed);
  const r = makeRng(seed), C = CLS[kind] || CLS.small, L = C.L;
  const pal = r.pick(PAL), F = r.pick(FUSE), Wg = r.pick(WINGS), Tl = r.pick(TAILS);
  const eng = r.pick(C.eng), wpn = r.pick(C.wpn), ck = r.int(0, COCKPITS.length - 1), dec = r.int(0, DECALS.length - 1);
  const wk = C.wk * r.range(0.85, 1.2), sx = C.span * r.range(0.85, 1.2), sy = r.range(0.85, 1.15), paintWing = r.chance(0.6), canard = r.chance(0.25);
  const P = new Plan(), wy = F.wing * L, ty = F.tail * L, rootX = hwAt(F, F.wing) * L * wk * 0.4;
  const wingPts = Wg.p.map(([x, y]) => [rootX + x * L * sx, wy + y * L * sy]), span = Math.max(...wingPts.map((p) => p[0]));
  const at = ([f, y]) => [rootX + f * (span - rootX), wy + y * L * sy]; // 挂架 / 翼尖位置（展向比例）
  const pyl = Wg.pyl.map(at), tip = [rootX + Wg.tip[0] * L * sx, wy + Wg.tip[1] * L * sy];
  const fusePts = (() => { const R = F.p.map(([y, w]) => [w * L * wk, y * L]); return R.concat(mir(R).reverse()); })();
  const guns = [], nozzles = [], turrets = [];
  const hull = pal.hull, wingCols = paintWing ? pal.paint : hull;
  // 尾翼
  if (Tl.p) {
    const tp = Tl.p.map(([x, y]) => [x * L * sx * 0.9 + hwAt(F, F.tail) * L * wk * 0.3, ty + y * L]);
    for (const s of [1, -1]) { const q = s > 0 ? tp : mir(tp); P.add(q, (x) => fillPoly(x, q, paintWing ? hull : pal.paint, 'v')); }
  }
  // 主翼（左右）+ 翼尖垂尾 / 翼尖吊舱 + 涂装
  for (const s of [1, -1]) {
    const q = s > 0 ? wingPts : mir(wingPts);
    P.add(q, (x) => {
      fillPoly(x, q, wingCols, 'v');
      x.strokeStyle = 'rgba(0,0,0,0.22)'; x.lineWidth = 1; for (const f of [0.35, 0.65]) { const [px, py] = at([f, 0]); x.beginPath(); x.moveTo(s * px, py - 0.08 * L); x.lineTo(s * px, py + 0.1 * L); x.stroke(); }
      if (dec === 1) { const [a, b] = at([0.62, -0.05]), [c, d] = at([0.62, 0.15]); x.strokeStyle = pal.mark; x.lineWidth = 3; x.beginPath(); x.moveTo(s * a, b); x.lineTo(s * c, d); x.stroke(); }
      if (dec === 2) { const [a, b] = at([0.55, 0.06]); oval(x, s * a, b, 0.045 * L, 0.045 * L, pal.mark, '#000'); oval(x, s * a, b, 0.022 * L, 0.022 * L, pal.paint[1]); }
    });
    if (Wg.fin) { const f = [[tip[0] - 0.01 * L, tip[1] - 0.12 * L], [tip[0] + 0.01 * L, tip[1] - 0.1 * L], [tip[0] + 0.012 * L, tip[1] + 0.04 * L], [tip[0] - 0.012 * L, tip[1] + 0.04 * L]].map(([a, b]) => [s * a, b]); P.add(f, (x) => fillPoly(x, f, pal.paint, 'h')); }
    if (Wg.tipPod) { const px = s * tip[0], pts = [[px - 0.025 * L, tip[1] - 0.16 * L], [px + 0.025 * L, tip[1] + 0.1 * L]]; P.add(pts, (x) => pod(x, px, tip[1] - 0.16 * L, 0.05 * L, 0.26 * L, hull)); }
  }
  if (canard) { const cp = [[0.03, -0.04], [0.14, 0.0], [0.145, 0.03], [0.03, 0.02]].map(([x, y]) => [x * L * sx + hwAt(F, -0.2) * L * wk * 0.5, (F.ck + 0.1) * L + y * L]); for (const s of [1, -1]) { const q = s > 0 ? cp : mir(cp); P.add(q, (x) => fillPoly(x, q, hull, 'v')); } }
  // 发动机：0 单喷口 / 1 双喷口 / 2 翼下双吊舱 / 3 翼下四吊舱 / 4 机身侧短舱 / 5 环形尾推
  const tailY = 0.5 * L, podW = 0.075 * L * (kind === 'heavy' ? 1.2 : 1), podH = 0.3 * L;
  const podAt = (p, s) => { const cx = s * p[0], y0 = p[1] - podH * 0.45; P.add([[cx - podW, y0], [cx + podW, y0 + podH]], (x) => { pod(x, cx, y0, podW, podH, wingCols === hull ? pal.paint : hull); oval(x, cx, y0 + 3, podW * 0.32, podW * 0.2, '#0b0b0e'); nozzle(x, cx, y0 + podH - 1, podW * 0.38, pal.glow); }); nozzles.push([cx, y0 + podH]); };
  if (eng === 2) for (const s of [1, -1]) podAt(pyl[0], s);
  if (eng === 3) for (const s of [1, -1]) { podAt(pyl[0], s); podAt(pyl[1], s); }
  if (eng === 4) for (const s of [1, -1]) { const cx = s * (hwAt(F, 0.1) * L * wk + 0.035 * L), y0 = -0.15 * L, h = 0.5 * L; P.add([[cx - podW, y0], [cx + podW, y0 + h]], (x) => { pod(x, cx, y0, podW * 0.9, h, hull); nozzle(x, cx, y0 + h - 1, podW * 0.34, pal.glow); }); nozzles.push([cx, y0 + h]); }
  // 机身 + 面板线
  P.add(fusePts, (x) => {
    fillPoly(x, fusePts, hull, 'h');
    x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 1;
    for (const t of [-0.1, 0.15, 0.32]) { const w = hwAt(F, t) * L * wk; x.beginPath(); x.moveTo(-w * 0.85, t * L); x.lineTo(w * 0.85, t * L); x.stroke(); }
    if (dec === 3) { x.fillStyle = pal.paint[1]; const t = 0.22, w = hwAt(F, t) * L * wk * 0.9; x.fillRect(-w, t * L, w * 2, 0.05 * L); }
    if (dec === 1 || dec === 2) { x.fillStyle = pal.paint[1]; x.fillRect(-0.012 * L, -0.15 * L, 0.024 * L, 0.5 * L); }
  });
  if (eng === 0 || eng === 1 || eng === 5 || eng === 2 || eng === 3) {
    const n = eng === 1 ? [-1, 1] : [0], off = hwAt(F, 0.48) * L * wk * 0.45;
    if (eng === 5) { const rr = 0.07 * L; P.add([[-rr, tailY - rr], [rr, tailY + rr]], (x) => { oval(x, 0, tailY - rr * 0.3, rr, rr, '#1a1b20', '#000'); oval(x, 0, tailY - rr * 0.3, rr * 0.62, rr * 0.62, pal.glow); }); nozzles.push([0, tailY + rr * 0.6]); }
    else for (const k of n) { const cx = k * off, rr = Math.max(3, hwAt(F, 0.48) * L * wk * (n.length > 1 ? 0.4 : 0.7)); P.add([[cx - rr, tailY - rr], [cx + rr, tailY + rr]], (x) => nozzle(x, cx, tailY - 1, rr, pal.glow)); nozzles.push([cx, tailY]); }
  }
  if (Tl.fin) for (const s of [1, -1]) { const [fx, f0, f1] = Tl.fin, cx = s * (fx * L + hwAt(F, F.tail) * L * wk * 0.6), q = [[cx - 0.012 * L, ty + f0 * L], [cx + 0.012 * L, ty + f0 * L + 0.02 * L], [cx + 0.014 * L, ty + f1 * L], [cx - 0.014 * L, ty + f1 * L]]; P.add(q, (x) => fillPoly(x, q, pal.paint, 'h')); }
  // 座舱
  const cy = F.ck * L, cw = hwAt(F, F.ck) * L * wk;
  P.add([[-cw, cy - 0.1 * L], [cw, cy + 0.1 * L]], (x) => {
    if (ck === 0) canopy(x, 0, cy, cw * 0.55, 0.07 * L, pal.canopy);
    else if (ck === 1) canopy(x, 0, cy + 0.03 * L, cw * 0.45, 0.12 * L, pal.canopy);
    else if (ck === 2) { canopy(x, 0, cy - 0.03 * L, cw * 0.45, 0.06 * L, pal.canopy); canopy(x, 0, cy + 0.08 * L, cw * 0.45, 0.055 * L, pal.canopy); }
    else if (ck === 3) { x.fillStyle = '#0a0a0e'; x.fillRect(-cw * 0.7, cy - 0.015 * L, cw * 1.4, 0.03 * L); x.fillStyle = pal.canopy; x.fillRect(-cw * 0.6, cy - 0.006 * L, cw * 1.2, 0.012 * L); }
    else { oval(x, 0, cy, cw * 0.5, cw * 0.5, '#111', '#000'); glowDot(x, 0, cy, cw * 0.6, pal.glow); }
  });
  // 武器
  const nose = [0, -0.5 * L];
  if (wpn === 0) guns.push(nose);
  if (wpn === 1) for (const s of [1, -1]) { const gx = s * tip[0], gy = tip[1] - 0.1 * L; P.add([[gx - 2, gy - 4], [gx + 2, gy + 0.1 * L]], (x) => { x.fillStyle = '#0c0d10'; x.fillRect(gx - 1.5, gy, 3, 0.12 * L); }); guns.push([gx, gy]); }
  if (wpn === 2) for (const s of [1, -1]) { const [px, py] = pyl[pyl.length - 1]; for (const d of [-0.02, 0.02]) { const gx = s * px + d * L, y0 = py - 0.1 * L; P.add([[gx - 3, y0], [gx + 3, y0 + 0.16 * L]], (x) => { x.fillStyle = '#d7dce6'; x.beginPath(); x.roundRect(gx - 2, y0, 4, 0.15 * L, 2); x.fill(); x.fillStyle = pal.paint[1]; x.fillRect(gx - 2, y0, 4, 4); }); guns.push([gx, y0]); } }
  if (wpn === 3) for (const s of [-1, 1]) { const gx = s * 0.02 * L; P.add([[gx - 2, -0.56 * L], [gx + 2, -0.4 * L]], (x) => { x.fillStyle = '#0c0d10'; x.fillRect(gx - 1.5, -0.56 * L, 3, 0.14 * L); }); guns.push([gx, -0.56 * L]); }
  const tR = (kind === 'heavy' ? 0.045 : 0.06) * L;
  if (wpn === 4) { turrets.push({ x: 0, y: -0.08 * L, type: r.int(0, 4), r: tR }); if (kind === 'heavy') turrets.push({ x: 0, y: 0.24 * L, type: r.int(0, 2), r: tR }); }
  if (wpn === 5) { const t = r.int(0, 5); for (const s of [1, -1]) { turrets.push({ x: s * pyl[0][0], y: pyl[0][1], type: t, r: tR }); if (kind === 'heavy') turrets.push({ x: s * pyl[1][0], y: pyl[1][1], type: t, r: tR * 0.85 }); } }
  for (const t of turrets) { P.add([[t.x - t.r * 1.3, t.y - t.r * 1.3], [t.x + t.r * 1.3, t.y + t.r * 1.3]], (x) => { oval(x, t.x, t.y, t.r * 1.25, t.r * 1.25, '#1a1c22', 'rgba(0,0,0,0.9)'); }); guns.push([t.x, t.y - t.r * 2]); }
  const R = P.render(3), o = (p) => [p[0] + R.ox, p[1] + R.oy];
  return {
    c: R.c, w: R.w, h: R.h, pal: pal.id, kind,
    guns: guns.map(o), nozzles: nozzles.map(o), turrets: turrets.map((t) => ({ ...t, x: t.x + R.ox, y: t.y + R.oy })),
    r: Math.min(R.w, R.h) * 0.4,
    parts: [F.id, Wg.id, Tl.id, ENGINES[eng], COCKPITS[ck], WEAPONS[wpn], DECALS[dec], pal.id],
  };
}

// ---------- 组装一个 Boss ----------
// 核心舰体（6 种）+ 0～3 节装甲翼段（5 种，左右镜像、逐节外接）+ 后部发动机组 + 发光核心 + 6～12 个独立炮塔
const HULLS = [
  { id: 'H01 箭头', p: [[-0.5, 0], [-0.35, 0.22], [-0.1, 0.42], [0.2, 0.5], [0.4, 0.45], [0.5, 0.28]] },
  { id: 'H02 六角', p: [[-0.5, 0.05], [-0.46, 0.22], [-0.25, 0.4], [0.25, 0.4], [0.46, 0.22], [0.5, 0.05]] },
  { id: 'H03 椭圆', p: Array.from({ length: 13 }, (_, i) => { const a = -Math.PI / 2 + i / 12 * Math.PI; return [Math.sin(a) * 0.5, Math.cos(a) * 0.36 + 0.001]; }) },
  { id: 'H04 菱形', p: [[-0.5, 0], [-0.1, 0.46], [0.2, 0.38], [0.5, 0.1]] },
  { id: 'H05 新月', p: [[-0.5, 0.1], [-0.3, 0.3], [0, 0.5], [0.3, 0.5], [0.42, 0.3], [0.3, 0.15], [0.5, 0.02]] },
  { id: 'H06 双体', p: [[-0.5, 0.18], [-0.42, 0.26], [0.3, 0.3], [0.5, 0.24], [0.5, 0.12], [0.1, 0.1]] },
];
const SEGS = [
  { id: 'S01 方块', p: [[0, -0.12], [0.28, -0.02], [0.3, 0.12], [0, 0.16]] },
  { id: 'S02 刀翼', p: [[0, -0.08], [0.32, 0.1], [0.3, 0.18], [0, 0.12]] },
  { id: 'S03 前爪', p: [[0, -0.04], [0.18, -0.16], [0.3, -0.1], [0.26, 0.14], [0, 0.1]] },
  { id: 'S04 六角舱', p: [[0, -0.1], [0.22, -0.1], [0.26, 0], [0.22, 0.1], [0, 0.1]] },
  { id: 'S05 细梁', p: [[0, -0.02], [0.36, 0.04], [0.38, 0.1], [0, 0.08]] },
];
const hullHw = (p, t) => { if (t <= p[0][0]) return p[0][1]; for (let i = 1; i < p.length; i++) if (t <= p[i][0]) { const [y0, w0] = p[i - 1], [y1, w1] = p[i]; return w0 + (w1 - w0) * (t - y0) / (y1 - y0); } return p[p.length - 1][1]; };
export function buildBoss(seed, opt) {
  if (KIT && !(opt && opt.proc)) return kitBoss(seed);
  const r = makeRng(seed), pal = r.pick(PAL), H = r.pick(HULLS), L = r.range(300, 360), wk = r.range(0.85, 1.15), P = new Plan();
  const hullPts = (() => { const R = H.p.map(([y, w]) => [w * L * wk, y * L]); return R.concat(mir(R).reverse()); })();
  const turrets = [], nozzles = [], nSeg = r.int(0, 3), segs = [];
  // 装甲翼段：从舰体侧边 y=segY 处向外逐节接
  let ex = hullHw(H.p, 0.05) * L * wk * 0.9, ey = r.range(-0.05, 0.15) * L;
  for (let i = 0; i < nSeg; i++) {
    const S = r.pick(SEGS), k = r.range(0.85, 1.2) * (1 - i * 0.15), pts = S.p.map(([x, y]) => [ex + x * L * k, ey + y * L * k]), maxX = Math.max(...pts.map((p) => p[0]));
    segs.push({ pts, cols: i % 2 ? pal.hull : pal.paint, cx: (ex + maxX) / 2, cy: ey + 0.02 * L * k });
    ex = maxX - 0.03 * L; ey += r.range(-0.04, 0.06) * L;
  }
  for (const s of segs) for (const m of [1, -1]) { const q = m > 0 ? s.pts : mir(s.pts); P.add(q, (x) => { fillPoly(x, q, s.cols, 'v'); x.strokeStyle = 'rgba(0,0,0,0.3)'; x.lineWidth = 1.5; const [a, b, c, d] = bb(q); x.beginPath(); x.moveTo((a + c) / 2, b + 4); x.lineTo((a + c) / 2, d - 4); x.stroke(); }); }
  // 后部发动机组
  const nEng = r.int(1, 4), rearY = H.p[H.p.length - 1][0] * L, rearW = H.p[H.p.length - 1][1] * L * wk;
  for (let i = 0; i < nEng; i++) for (const m of [1, -1]) { const cx = m * (rearW * 0.2 + i * Math.max(16, rearW * 0.7 / nEng)), cy = rearY - 6; if (Math.abs(cx) > rearW + 30) continue; P.add([[cx - 12, cy - 30], [cx + 12, cy + 14]], (x) => { pod(x, cx, cy - 30, 20, 40, pal.hull); nozzle(x, cx, cy + 9, 8, pal.glow); }); nozzles.push([cx, cy + 14]); }
  // 舰体 + 内层装甲 + 面板
  const inner = hullPts.map(([x, y]) => [x * 0.68, y * 0.72 + 0.03 * L]);
  P.add(hullPts, (x) => {
    fillPoly(x, hullPts, pal.hull, 'h', 'rgba(0,0,0,0.9)', 2.5);
    fillPoly(x, inner, pal.paint, 'h', 'rgba(0,0,0,0.6)', 2);
    x.strokeStyle = 'rgba(0,0,0,0.28)'; x.lineWidth = 1.5; for (let t = -0.35; t < 0.45; t += 0.1) { const w = hullHw(H.p, t) * L * wk * 0.92; x.beginPath(); x.moveTo(-w, t * L); x.lineTo(w, t * L); x.stroke(); }
  });
  const core = [0, r.range(-0.08, 0.1) * L], coreR = r.range(0.07, 0.1) * L;
  P.add([[-coreR, core[1] - coreR], [coreR, core[1] + coreR]], (x) => {
    const g = x.createRadialGradient(0, core[1], 2, 0, core[1], coreR); g.addColorStop(0, '#fff6d0'); g.addColorStop(0.3, pal.glow); g.addColorStop(0.75, '#3a0606'); g.addColorStop(1, '#100'); oval(x, 0, core[1], coreR, coreR, g, '#000');
    x.strokeStyle = 'rgba(255,255,255,0.15)'; x.lineWidth = 2; x.beginPath(); x.arc(0, core[1], coreR * 1.25, 0, TAU); x.stroke();
  });
  // 炮塔挂点：舰体上下几排 + 每节翼段中心 + 机头，左右对称
  const cand = [];
  for (const t of [-0.32, -0.18, 0.15, 0.3]) { const w = hullHw(H.p, t) * L * wk; if (w > 30) cand.push([w * r.range(0.45, 0.7), t * L]); }
  for (const s of segs) cand.push([s.cx, s.cy]);
  const nT = clamp(r.int(3, 6), 1, cand.length);
  for (let i = 0; i < nT; i++) { const [px, py] = cand.splice(r.int(0, cand.length - 1), 1)[0], type = r.int(0, 5), tr = r.range(11, 16); for (const m of [1, -1]) turrets.push({ x: m * px, y: py, type, r: tr }); }
  if (r.chance(0.7)) turrets.push({ x: 0, y: (H.p[0][0] + 0.12) * L, type: r.pick([1, 4, 5]), r: 17 });
  for (const t of turrets) P.add([[t.x - t.r * 1.4, t.y - t.r * 1.4], [t.x + t.r * 1.4, t.y + t.r * 1.4]], (x) => oval(x, t.x, t.y, t.r * 1.3, t.r * 1.3, '#1a1c22', 'rgba(0,0,0,0.9)'));
  const R = P.render(4), o = (p) => [p[0] + R.ox, p[1] + R.oy];
  return {
    c: R.c, w: R.w, h: R.h, pal: pal.id, kind: 'boss', core: o(core), coreR, nozzles: nozzles.map(o), guns: turrets.map((t) => o([t.x, t.y - t.r * 2])),
    turrets: turrets.map((t) => ({ ...t, x: t.x + R.ox, y: t.y + R.oy })), r: Math.min(R.w, R.h) * 0.38,
    parts: [H.id, ...segs.map((_, i) => `翼段${i + 1}`), `发动机×${nozzles.length}`, `炮塔×${turrets.length}`, pal.id],
  };
}

// ---------- 炮塔贴图（单独一张，可旋转瞄准、可被单独击毁；炮管朝上） ----------
const turCache = new Map();
export function turretTex(type, palId, size = 16) {
  const key = type + palId + size; if (turCache.has(key)) return turCache.get(key);
  const pal = PAL.find((p) => p.id === palId) || PAL[0], r = size, S = Math.ceil(r * 4.4), c = mk(S, S), x = c.getContext('2d'), cx = S / 2, cy = S / 2 + r * 0.5;
  x.fillStyle = '#0d0e12';
  const barrel = (dx, w, len) => x.fillRect(cx + dx - w / 2, cy - len, w, len);
  if (type === 0) barrel(0, r * 0.32, r * 2);
  else if (type === 1) { barrel(-r * 0.3, r * 0.26, r * 2); barrel(r * 0.3, r * 0.26, r * 2); }
  else if (type === 2) for (const d of [-0.45, -0.15, 0.15, 0.45]) barrel(d * r, r * 0.16, r * 1.6);
  else if (type === 4) barrel(0, r * 0.5, r * 2.3);
  else if (type === 5) { barrel(0, r * 0.22, r * 1.8); glowDot(x, cx, cy - r * 1.8, r * 0.5, pal.glow); }
  const g = x.createRadialGradient(cx - r * 0.35, cy - r * 0.35, 1, cx, cy, r); g.addColorStop(0, pal.hull[2]); g.addColorStop(0.5, pal.hull[1]); g.addColorStop(1, pal.hull[0]);
  if (type === 3) { x.fillStyle = g; x.beginPath(); x.roundRect(cx - r, cy - r * 1.1, r * 2, r * 2, 3); x.fill(); x.strokeStyle = '#000'; x.lineWidth = 1.5; x.stroke(); x.fillStyle = '#0d0e12'; for (const dx of [-0.5, 0, 0.5]) for (const dy of [-0.55, 0]) { x.beginPath(); x.arc(cx + dx * r, cy + dy * r, r * 0.18, 0, TAU); x.fill(); } }
  else { oval(x, cx, cy, r, r, g, 'rgba(0,0,0,0.9)'); oval(x, cx, cy, r * 0.4, r * 0.4, pal.paint[1]); }
  const out = { c, ax: cx / S, ay: cy / S, muzzle: r * (type === 4 ? 2.3 : 2) };
  turCache.set(key, out); return out;
}

// =====================================================================
// 手绘部件（assets/air/kit.json + PNG）：有就用手绘，没有就用上面的程序占位
// 挂点约定见素材规范：机身 wings / tailplanes 给左右两个挂点，右半翼 root 贴右挂点、左翼镜像；
// 主翼 pylonInner / pylonOuter / tip；发动机 exhaust；炮塔绕 pivot 转；Boss 舰体 core / turrets / wings，翼段 outer 接下一节。
// =====================================================================
let KIT = null;
export const getKit = () => KIT;
export async function loadKit(base = 'assets/air/') {
  if (KIT && !KIT.lo) return KIT;
  const meta = await (await fetch(base + 'kit.json', { cache: 'no-cache' })).json(), img = {};
  await Promise.all(Object.entries(meta.parts).map(([id, p]) => new Promise((ok, bad) => { const im = new Image(); im.onload = () => { img[id] = im; ok(); }; im.onerror = bad; im.src = base + p.file; })));
  paintCache.clear(); bottomCache.clear(); // 先前可能用低清部件涂过色 / 量过尺寸
  KIT = { parts: meta.parts, img, ids: (pre) => Object.keys(meta.parts).filter((k) => new RegExp('^' + pre + '[-\\d]').test(k)) }; // 'T' 不含 TU、'C' 不含 CO
  return KIT;
}
export function setKit(k) { KIT = k; paintCache.clear(); bottomCache.clear(); } // 图鉴页切换「手绘 / 程序占位」

// KIT/02（assets/air/k2/）：旗舰、僚机、卖墙战舰、护盾带、弹药、爆炸序列帧、云。单独一张清单，编号不和 KIT/01 混（两边都有 W 开头）
// 序列帧（X1 / X2 / X3）在这里切成单帧画布：整条图有 6144px 宽，超过部分手机 GPU 的贴图上限
let KIT2 = null;
export const getKit2 = () => KIT2;
export async function loadKit2(base = 'assets/air/k2/') {
  if (KIT2) return KIT2;
  const meta = await (await fetch(base + 'kit.json', { cache: 'no-cache' })).json(), img = {}, frames = {};
  await Promise.all(Object.entries(meta.parts).map(([id, p]) => new Promise((ok, bad) => { const im = new Image(); im.onload = () => { img[id] = im; ok(); }; im.onerror = bad; im.src = base + p.file; })));
  for (const [id, p] of Object.entries(meta.parts)) if (p.frames) {
    const [fw, fh] = p.frames.size, out = [];
    for (let i = 0; i < p.frames.count; i++) { const c = document.createElement('canvas'); c.width = fw; c.height = fh; c.getContext('2d').drawImage(img[id], i * fw, 0, fw, fh, 0, 0, fw, fh); out.push(c); }
    frames[id] = out;
  }
  KIT2 = { parts: meta.parts, img, frames, variants: meta.variants || {} };
  return KIT2;
}

// KIT/03（assets/air/k3/combat.json）：卖方四艘母舰（各 4 档战损）+ 舰载机、买方「侧风」截击机、专属弹体和命中特效。
// 母舰贴图较大，ship(type) 按需加载；其余（弹体、特效、舰载机、侧风）一次加载。序列图切成单帧画布；每个机体用首帧算 128px 宽的透明度掩码做命中判定（夜镰的镂空也算准）。
let KIT3 = null;
export async function loadKit3(base = 'assets/air/k3/') {
  if (KIT3) return KIT3;
  const data = await (await fetch(base + 'combat.json', { cache: 'no-cache' })).json(), img = {}, frames = {}, masks = {}, pend = {};
  const ld = (k) => img[k] ? Promise.resolve() : new Promise((ok, bad) => { const im = new Image(); im.onload = () => { img[k] = im; ok(); }; im.onerror = () => bad(new Error('KIT/03 ' + data.sprites[k].file)); im.src = base + data.sprites[k].file; });
  const mask = (k, im) => { const w = 128, h = Math.max(12, Math.round(128 * im.naturalHeight / im.naturalWidth)), c = mk(w, h), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, w, h); const D = x.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) a[i] = D[i * 4 + 3]; masks[k] = { w, h, a }; };
  const isShip = (k) => /^(iron|ivory|scythe|whale)-\d$/.test(k);
  await Promise.all(Object.keys(data.sprites).filter((k) => !isShip(k)).map(ld));
  for (const [k, s] of Object.entries(data.sprites)) if (s.frames && img[k]) { const n = s.frames, fw = img[k].naturalWidth / n, fh = img[k].naturalHeight; frames[k] = Array.from({ length: n }, (_, i) => { const c = mk(fw, fh); c.getContext('2d').drawImage(img[k], i * fw, 0, fw, fh, 0, 0, fw, fh); return c; }); }
  for (const [k, u] of Object.entries(data.units)) if (img[u.frames[0]]) mask(k, img[u.frames[0]]);
  KIT3 = { data, img, frames, masks,
    ship(type) { return pend[type] || (pend[type] = Promise.all(data.units[type].frames.map(ld)).then(() => { mask(type, img[data.units[type].frames[0]]); return type; })); } };
  return KIT3;
}

// 换色：部件上的红色涂装 → 8 套涂装色之一（金属、青白座舱、琥珀核心保留本色）
export const KPAL = [
  { id: 'k0', name: '原色红' }, { id: 'k1', name: '橙', h: 26, s: 0.95 }, { id: 'k2', name: '琥珀', h: 44, s: 0.95 }, { id: 'k3', name: '品红', h: 322, s: 0.8 },
  { id: 'k4', name: '紫', h: 276, s: 0.65 }, { id: 'k5', name: '毒绿', h: 96, s: 0.7 }, { id: 'k6', name: '枪灰', h: 0, s: 0, l: 0.75 }, { id: 'k7', name: '白', h: 0, s: 0, l: 1.55 },
];
const paintCache = new Map();
function hsl2rgb(h, s, l) { const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)); return [f(0) * 255, f(8) * 255, f(4) * 255]; }
export function kitCanvas(id, palId = 'k0') {
  const key = id + '|' + palId; let c = paintCache.get(key); if (c) return c;
  const im = KIT.img[id]; c = mk(im.naturalWidth, im.naturalHeight); const x = c.getContext('2d'); x.drawImage(im, 0, 0);
  const P = KPAL.find((p) => p.id === palId);
  if (P && P.h != null) {
    const d = x.getImageData(0, 0, c.width, c.height), D = d.data;
    for (let i = 0; i < D.length; i += 4) {
      if (D[i + 3] < 8) continue; const r = D[i] / 255, g = D[i + 1] / 255, b = D[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn;
      if (dd < 0.18 || mx !== r) continue; const s = dd / (1 - Math.abs(2 * l - 1)), h = ((g - b) / dd + 6) % 6 * 60; if (s < 0.45 || (h > 18 && h < 340)) continue;
      const [R, G, B] = hsl2rgb(P.h, P.s ? Math.min(1, s * P.s) : 0, Math.min(0.92, l * (P.l || 1))); D[i] = R; D[i + 1] = G; D[i + 2] = B;
    }
    x.putImageData(d, 0, 0);
  }
  paintCache.set(key, c); return c;
}
export function kitPart(id) { return KIT && KIT.parts[id]; }

// 精灵规划：每个部件 = (图, 挂点 ax/ay, 图上的对齐点 rx/ry, 缩放 sx/sy, 是否镜像)
class SPlan {
  constructor() { this.ops = []; this.b = [1e9, 1e9, -1e9, -1e9]; }
  put(c, ax, ay, rx, ry, sx, sy = sx, flip = false) {
    const w = c.width, h = c.height, x0 = flip ? ax - (w - rx) * sx : ax - rx * sx, x1 = flip ? ax + rx * sx : ax + (w - rx) * sx, b = this.b;
    b[0] = Math.min(b[0], x0); b[1] = Math.min(b[1], ay - ry * sy); b[2] = Math.max(b[2], x1); b[3] = Math.max(b[3], ay + (h - ry) * sy);
    this.ops.push((x) => { x.save(); x.translate(ax, ay); x.scale(flip ? -sx : sx, sy); x.drawImage(c, -rx, -ry); x.restore(); });
  }
  render(pad = 3) {
    const [x0, y0, x1, y1] = this.b, c = mk(x1 - x0 + pad * 2, y1 - y0 + pad * 2), x = c.getContext('2d'), ox = pad - x0, oy = pad - y0;
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.translate(ox, oy); for (const f of this.ops) f(x); return { c, ox, oy, w: c.width, h: c.height };
  }
}
const KRES = 2; // 手绘飞机按 2 倍分辨率烘焙（高分屏清晰），显示时除回去

function kitAircraft(kind, seed) {
  const r = makeRng(seed), C = CLS[kind] || CLS.small, bs = C.L * KRES / 512, pal = r.pick(KPAL).id;
  const Fid = r.pick(KIT.ids('F')), Wid = r.pick(KIT.ids('W')), Tid = r.pick(KIT.ids('T')), Cid = r.pick(KIT.ids('C')), Eid = r.pick(KIT.ids('E1'));
  const F = KIT.parts[Fid].anchors, Wa = KIT.parts[Wid].anchors, Ta = KIT.parts[Tid].anchors, Ea = KIT.parts[Eid].anchors;
  const P = new SPlan(), at = ([x, y]) => [(x - F.center[0]) * bs, (y - F.center[1]) * bs]; // 机身像素 → 以机身中心为原点
  const span = (kind === 'heavy' ? 1.15 : 1) * r.range(0.88, 1.12), chord = r.range(0.9, 1.1), tk = r.range(0.85, 1.1);
  const ws = [bs * span, bs * chord], [wl, wr] = [at(F.wings[0]), at(F.wings[1])], [tl, tr] = [at(F.tailplanes[0]), at(F.tailplanes[1])];
  const onWing = (p, side) => { const ax = side > 0 ? wr[0] : wl[0]; return [ax + side * (p[0] - Wa.root[0]) * ws[0], wr[1] + (p[1] - Wa.root[1]) * ws[1]]; };
  const cv = (id) => kitCanvas(id, pal), guns = [], nozzles = [], turrets = [];
  // 尾翼 → 主翼 → 吊舱 → 机身 → 座舱（后画的压在上面）
  for (const s of [1, -1]) P.put(cv(Tid), s > 0 ? tr[0] : tl[0], tr[1], Ta.root[0], Ta.root[1], bs * tk, bs * tk, s < 0);
  for (const s of [1, -1]) P.put(cv(Wid), s > 0 ? wr[0] : wl[0], wr[1], Wa.root[0], Wa.root[1], ws[0], ws[1], s < 0);
  const pods = kind === 'heavy' ? ['pylonInner', 'pylonOuter'] : kind === 'mid' ? (r.chance(0.7) ? ['pylonInner'] : []) : (r.chance(0.5) ? ['pylonInner'] : []);
  const ps = bs * 0.82 * (kind === 'heavy' ? 1.1 : 1);
  for (const pk of pods) for (const s of [1, -1]) { const [px, py] = onWing(Wa[pk], s); P.put(cv(Eid), px, py, Ea.center[0], Ea.center[1], ps); nozzles.push([px, py + (Ea.exhaust[1] - Ea.center[1]) * ps]); }
  P.put(cv(Fid), 0, 0, F.center[0], F.center[1], bs);
  const [cx, cy] = at(F.cockpit); P.put(cv(Cid), cx, cy, KIT.parts[Cid].anchors.center[0], KIT.parts[Cid].anchors.center[1], bs * 0.68);
  nozzles.push(at(F.exhaust));
  // 武器：小飞机机头炮 / 翼尖炮；炮艇、轰炸机挂可转动炮塔（背部 + 翼上）
  const nose = at([F.center[0], 6]);
  if (kind === 'small') { if (r.chance(0.6)) guns.push(nose); if (!guns.length || r.chance(0.4)) for (const s of [1, -1]) guns.push(onWing(Wa.tip, s)); }
  else {
    const tu = r.pick(KIT.ids('TU')), tsc = bs * (kind === 'heavy' ? 0.8 : 0.72), tr2 = 27 * tsc;
    const [dx, dy] = at([F.center[0], F.center[1] + 40]); turrets.push({ x: dx, y: dy, img: tu, s: tsc, r: tr2 });
    if (kind === 'heavy') { const [bx, by] = at([F.center[0], F.center[1] + 150]); turrets.push({ x: bx, y: by, img: r.pick(KIT.ids('TU')), s: tsc * 0.85, r: tr2 * 0.85 }); } // 轰炸机：翼下四吊舱，所以第二门炮塔放机背后段
    else if (r.chance(0.45)) { const tu2 = r.pick(KIT.ids('TU')); for (const s of [1, -1]) { const [px, py] = onWing(Wa.pylonOuter, s); turrets.push({ x: px, y: py - 10 * bs, img: tu2, s: tsc * 0.85, r: tr2 * 0.85 }); } } // 炮艇：翼上一对（吊舱只挂内侧）
    guns.push(nose);
  }
  const R = P.render(3), o = (p) => [p[0] + R.ox, p[1] + R.oy];
  return {
    c: R.c, w: R.w, h: R.h, pal, kind, res: KRES, kit: true,
    guns: guns.map(o), nozzles: nozzles.map(o), turrets: turrets.map((t) => ({ ...t, x: t.x + R.ox, y: t.y + R.oy })),
    r: Math.min(R.w, R.h) * 0.4, parts: [Fid, Wid, Tid, Cid, pods.length ? Eid + '×' + pods.length * 2 : '无吊舱', ...new Set(turrets.map((t) => t.img)), KPAL.find((p) => p.id === pal).name],
  };
}

const bottomCache = new Map();
function bottomY(id, x) { // 部件在第 x 列最下面一个不透明像素（找 Boss 舰尾喷口位置）
  const key = id + ':' + x; if (bottomCache.has(key)) return bottomCache.get(key);
  const im = KIT.img[id], c = mk(1, im.naturalHeight), g = c.getContext('2d'); g.drawImage(im, x, 0, 1, im.naturalHeight, 0, 0, 1, im.naturalHeight);
  const D = g.getImageData(0, 0, 1, c.height).data; let y = c.height - 1; while (y > 0 && D[y * 4 + 3] < 40) y--;
  bottomCache.set(key, y); return y;
}
// Boss 的 res = 1.6：只有舰体时约 270 单位宽，带翼段时由战场限宽
function kitBoss(seed) {
  const r = makeRng(seed), bs = 0.45 * r.range(0.95, 1.05), pal = r.pick(KPAL).id, Hid = r.pick(KIT.ids('H')), H = KIT.parts[Hid].anchors;
  const P = new SPlan(), cv = (id) => kitCanvas(id, pal), at = ([x, y]) => [(x - H.center[0]) * bs, (y - H.center[1]) * bs];
  const turrets = [], nSeg = r.int(0, 2), segs = [];
  // 装甲翼段：第一节 root 接舰体 wings 挂点，之后每节接上一节的 outer
  let [ax, ay] = at(H.wings[1]), k = bs;
  for (let i = 0; i < nSeg; i++) { const Sid = r.pick(KIT.ids('S')), S = KIT.parts[Sid].anchors; segs.push({ Sid, S, ax, ay, k }); ax += (S.outer[0] - S.root[0]) * k; ay += (S.outer[1] - S.root[1]) * k; k *= 0.92; }
  const lx = at(H.wings[0])[0], rx0 = at(H.wings[1])[0];
  for (const g of segs) for (const s of [1, -1]) { const gx = s > 0 ? g.ax : lx - (g.ax - rx0); P.put(cv(g.Sid), gx, g.ay, g.S.root[0], g.S.root[1], g.k, g.k, s < 0); }
  P.put(cv(Hid), 0, 0, H.center[0], H.center[1], bs);
  const core = at(H.core); P.put(kitCanvas('CO01'), core[0], core[1], 128, 128, bs * 0.69);
  // 炮塔：舰体 6 个挂点（左右成对，同一对同款）+ 带炮座的翼段
  const tsc = bs * 1.35;
  for (let i = 0; i < H.turrets.length; i += 2) { const tu = r.pick(KIT.ids('TU')); for (const j of [i, i + 1]) { if (!H.turrets[j]) continue; const [x, y] = at(H.turrets[j]); turrets.push({ x, y, img: tu, s: tsc, r: 27 * tsc }); } }
  for (const g of segs) if (g.S.turrets) { const tu = r.pick(KIT.ids('TU')); for (const tp of g.S.turrets) for (const s of [1, -1]) { const dx = (tp[0] - g.S.root[0]) * g.k, y = g.ay + (tp[1] - g.S.root[1]) * g.k, x = s > 0 ? g.ax + dx : lx - (g.ax - rx0) - dx; turrets.push({ x, y, img: tu, s: g.k * 1.35, r: 27 * g.k * 1.35 }); } }
  const nozzles = [-0.07, 0.07].map((f) => { const px = Math.round(H.center[0] + f * 1024); return at([px, bottomY(Hid, px)]); });
  const R = P.render(4), o = (p) => [p[0] + R.ox, p[1] + R.oy];
  return {
    c: R.c, w: R.w, h: R.h, pal, kind: 'boss', res: 1.6, kit: true, core: o(core), coreR: 60 * bs, nozzles: nozzles.map(o), guns: turrets.map((t) => o([t.x, t.y - t.r * 2])),
    turrets: turrets.map((t) => ({ ...t, x: t.x + R.ox, y: t.y + R.oy })), r: Math.min(R.w, R.h) * 0.38,
    parts: [Hid, ...segs.map((g) => g.Sid), 'CO01', `炮塔×${turrets.length}`, KPAL.find((p) => p.id === pal).name],
  };
}

// 首屏低清图集（assets/air/lo/：lo.webp + lo.json，约 120 KB，一次请求）：旗舰 4 个姿态 + 僚机、KIT/01 敌机部件。
// 按原图尺寸放大成画布（锚点、缩放全按原图算，和高清图通用），用到哪张才放大哪张；高清图到了由调用方换掉
let LO = null;
export async function loadLo(base = 'assets/air/lo/') {
  if (LO) return LO;
  const j = (u) => fetch(u, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(u + ' HTTP ' + r.status); return r.json(); });
  const [meta, k1, k2] = await Promise.all([j(base + 'lo.json'), j('assets/air/kit.json'), j('assets/air/k2/kit.json')]);
  const atlas = new Image(); atlas.src = base + meta.atlas + (meta.rev ? '?v=' + meta.rev : ''); // rev = 图集内容哈希：重新生成后不会拿到缓存里的旧图 await atlas.decode();
  const made = {};
  const get = (key) => {
    if (made[key]) return made[key]; const it = meta.items[key]; if (!it) return null;
    const [x, y, w, h, W, H] = it, c = mk(W, H), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(atlas, x, y, w, h, 0, 0, W, H);
    c.naturalWidth = W; c.naturalHeight = H; return (made[key] = c); // 部件代码按 naturalWidth 取尺寸
  };
  const img = {}; for (const id of Object.keys(k1.parts)) Object.defineProperty(img, id, { get: () => get('a/' + id), enumerable: true });
  LO = { get, k2parts: k2.parts, kit: { lo: true, parts: k1.parts, img, ids: (pre) => Object.keys(k1.parts).filter((k) => new RegExp('^' + pre + '[-\\d]').test(k)) } };
  return LO;
}
export function useLoKit(k) { if (!KIT) setKit(k); return KIT === k; } // 高清部件还没到才用低清的
