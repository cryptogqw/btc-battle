// 空战版 · 无限地形：世界沿飞行方向切成一块块（chunk），每块按「世界坐标」取噪声，所以块与块无缝衔接。
// 海陆由「噪声 + 地貌段落偏置」决定：海洋 / 群岛 / 海岸（陆地在左或右）/ 平原 / 沙漠 / 雪原 / 工厂区 / 机场 / 港口 / 城市 / 油田。
// 段落一段接一段随机排（长 3～7 块，同一种不连着来），段落之间颜色渐变过渡；建筑群由建筑模块（厂房、储罐、烟囱、机库、跑道、雷达、
// 码头、吊车、集装箱、楼房……）按各自的规则拼出来，地面炮台 / 坦克 / 导弹车作为可击毁的地面敌人返回给战场。
// 现在全部是程序绘制；手绘素材到位后换成地表平铺纹理 + 建筑模块贴图（规范见素材规范文档）。
import { makeRng, getKit, kitCanvas } from './airkit.js?v=7fd7e564';
// 手绘地表：段落 → 平铺纹理（雪原暂无，用程序色）；海陆交界的沙滩用 GT8
const TILE = { sea: 'GT1-1', islands: 'GT1-1', coast: 'GT1-1', plain: 'GT1-1', airbase: 'GT1-1', desert: 'GT3-1', oil: 'GT3-1', factory: 'GT7-1', port: 'GT1-1', city: 'GT7-1' };
const K4 = 0.25; // 地面素材按 4 倍画（4px = 1 单位）
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sstep = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const mixC = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// 2D 值噪声 + 分形叠加（同一个 seed 在任何位置取值都固定 → 块与块拼得上）
function vnoise(seed) {
  const H = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed | 0, 1103515245); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  return (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf); return lerp(lerp(H(xi, yi), H(xi + 1, yi), u), lerp(H(xi, yi + 1), H(xi + 1, yi + 1), u), v) * 2 - 1; };
}
const fbm = (n, x, y, o = 4) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += n(x * f, y * f) * a; f *= 2.03; a *= 0.5; } return s; };

// 地貌段落：bias = 陆地偏置（越大越是陆地），ground = 地表色，site = 建筑群类型，w = 出现权重
export const SEGS = {
  sea: { name: '海洋', bias: () => -0.75, ground: '#4e7a3a', w: 3 },
  islands: { name: '群岛', bias: () => -0.2, ground: '#4f8a3c', w: 2 },
  coast: { name: '海岸', bias: (x, s) => (s.side ? x - 0.55 : 0.45 - x) * 2.4, ground: '#4a7d36', w: 2.5, site: 0.35 },
  plain: { name: '平原', bias: () => 0.45, ground: '#4c8238', w: 1.6, site: 0.3, forest: 0.6 },
  desert: { name: '沙漠', bias: () => 0.55, ground: '#c9a466', w: 1.2, site: 0.35, sand: 1 },
  snow: { name: '雪原', bias: () => 0.5, ground: '#dfe8ee', w: 0.8, site: 0.3, snow: 1 },
  factory: { name: '工厂区', bias: () => 0.5, ground: '#6d6a58', w: 2, site: 1, forest: 0.2, enemy: 1 },
  airbase: { name: '机场', bias: () => 0.55, ground: '#7a8752', w: 1.5, site: 1, enemy: 1 },
  port: { name: '港口', bias: (x, s) => (s.side ? x - 0.5 : 0.5 - x) * 3.2, ground: '#6a6a60', w: 1.3, site: 1, enemy: 1 },
  city: { name: '城市', bias: () => 0.5, ground: '#5f6a58', w: 1.4, site: 1, enemy: 1 },
  oil: { name: '油田', bias: () => 0.55, ground: '#a68a5c', w: 1, site: 1, sand: 0.6, enemy: 1 },
};
const SITES = { coast: ['camp', 'oil'], plain: ['camp', 'farm'], desert: ['oil', 'camp'], snow: ['camp', 'radar'], factory: ['factory'], airbase: ['airbase'], port: ['port'], city: ['city'], oil: ['oil'] };

export class Terrain {
  // W = 画面宽（CSS 像素），u = 战场缩放单位，res = 画布分辨率倍数
  constructor(seed, W, u, res = 1) {
    this.seed = seed >>> 0; this.W = W; this.u = u; this.res = res; this.CH = Math.round(360 * u);
    this.n1 = vnoise(seed); this.n2 = vnoise(seed + 77); this.n3 = vnoise(seed + 991);
    this.r = makeRng(seed ^ 0x5bd1e995); this.segs = []; this.mood = null;
  }
  // 行情偏好：'blue' = 多头攻城（往敌方工业区、基地飞），'red' = 空头攻城（多在海上）
  setMood(m) { this.mood = m || null; }
  _weight(k) { const s = SEGS[k]; let w = s.w; if (this.mood === 'blue' && s.enemy) w *= 3; if (this.mood === 'red' && (k === 'sea' || k === 'islands' || k === 'coast')) w *= 3; return w; }
  seg(d) {
    while (!this.segs.length || this.segs[this.segs.length - 1].d1 <= d) {
      const last = this.segs[this.segs.length - 1], d0 = last ? last.d1 : -this.CH * 2;
      const keys = Object.keys(SEGS).filter((k) => !last || k !== last.type);
      let sum = 0; for (const k of keys) sum += this._weight(k); let v = this.r() * sum, type = keys[0]; for (const k of keys) { v -= this._weight(k); if (v <= 0) { type = k; break; } }
      if (!last) type = 'sea';
      this.segs.push({ type, d0, d1: d0 + this.r.int(3, 7) * this.CH, side: this.r.chance(0.5) ? 1 : 0, i: this.segs.length });
      if (this.segs.length > 60) this.segs.splice(0, 20);
    }
    for (let i = this.segs.length - 1; i >= 0; i--) if (this.segs[i].d0 <= d) return this.segs[i];
    return this.segs[0];
  }
  // 地势高度（<0 水，0～0.06 沙滩，>0.06 陆地）；段落交界 260u 内平滑过渡
  height(x01, d) {
    const s = this.seg(d), S = SEGS[s.type], blend = 260 * this.u, t = sstep(0, blend, d - s.d0);
    let b = S.bias(x01, s);
    if (t < 1) { const p = this.seg(s.d0 - 1); b = lerp(SEGS[p.type].bias(x01, p), b, t); }
    const sc = 1 / (170 * this.u);
    return fbm(this.n1, x01 * this.W * sc, d * sc) * 0.8 + b;
  }
  groundCol(d) { const s = this.seg(d), t = sstep(0, 260 * this.u, d - s.d0), c = hex(SEGS[s.type].ground); return t < 1 ? mixC(hex(SEGS[this.seg(s.d0 - 1).type].ground), c, t) : c; }

  // 生成第 i 块：覆盖世界距离 [i·CH, (i+1)·CH)，画布第 0 行 = 远端（屏幕上方）
  chunk(i) {
    const { W, CH, u, res } = this, d0 = i * CH, cell = 3 * u, cw = Math.ceil(W / cell) + 1, chh = Math.ceil(CH / cell) + 1;
    const lo = document.createElement('canvas'); lo.width = cw; lo.height = chh;
    const lx = lo.getContext('2d'), img = lx.createImageData(cw, chh), D = img.data, hmap = new Float32Array(cw * chh);
    const deep = hex('#0b3b66'), shal = hex('#1c7a9c'), sand = hex('#d9c58e'), rock = hex('#6b6458');
    const kit = getKit(), masks = new Map(), blend = 260 * u, mAdd = (id, i, v) => { if (!id || v <= 0.004) return; let m = masks.get(id); if (!m) masks.set(id, (m = new Uint8ClampedArray(cw * chh * 4))); m[i * 4 + 3] += v * 255; };
    for (let yy = 0; yy < chh; yy++) {
      const d = d0 + CH - yy * cell, gc = this.groundCol(d), sg = this.seg(d), S = SEGS[sg.type], tb = sstep(0, blend, d - sg.d0), pt = tb < 1 ? TILE[this.seg(sg.d0 - 1).type] : null;
      for (let xx = 0; xx < cw; xx++) {
        const x01 = xx * cell / W, h = this.height(x01, d), j = this.n3(xx * cell / (14 * u), d / (14 * u)) * 0.5 + 0.5; hmap[yy * cw + xx] = h;
        if (kit) { const i = yy * cw + xx, wl = sstep(0.06, 0.1, h); mAdd(TILE[sg.type], i, wl * tb); mAdd(pt, i, wl * (1 - tb)); mAdd('GT8-1', i, sstep(-0.012, 0, h) * (1 - sstep(0.05, 0.09, h))); }
        let c;
        if (h < -0.1) c = mixC(shal, deep, clamp((-0.1 - h) * 2.2, 0, 1));
        else if (h < 0) c = mixC(shal, hex('#3aa7b5'), (h + 0.1) * 6);
        else if (h < 0.06) c = sand;
        else { c = mixC(gc, rock, sstep(0.75, 1.1, h)); const k = 0.86 + 0.26 * j; c = [c[0] * k, c[1] * k, c[2] * k]; if (S.sand) c = mixC(c, sand, 0.15 * j); }
        const o = (yy * cw + xx) * 4; D[o] = c[0]; D[o + 1] = c[1]; D[o + 2] = c[2]; D[o + 3] = 255;
      }
    }
    lx.putImageData(img, 0, 0);
    const cv = document.createElement('canvas'); cv.width = Math.ceil(W * res); cv.height = Math.ceil(CH * res);
    const x = cv.getContext('2d'); x.scale(res, res); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(lo, 0, 0, cw * cell, chh * cell);
    if (kit && masks.size) { // 手绘地表：按世界坐标平铺（块与块对齐），用海陆 / 段落权重做遮罩叠上去
      const tc = document.createElement('canvas'); tc.width = cv.width; tc.height = cv.height; const t2 = tc.getContext('2d'), mc = document.createElement('canvas'); mc.width = cw; mc.height = chh; const m2 = mc.getContext('2d');
      for (const [id, m] of masks) {
        const im = kit.img[id]; if (!im) continue; const k = u * K4, P = im.naturalHeight * k;
        t2.setTransform(res, 0, 0, res, 0, 0); t2.globalCompositeOperation = 'source-over'; t2.clearRect(0, 0, W, CH);
        const pat = t2.createPattern(im, 'repeat'); pat.setTransform(new DOMMatrix([k, 0, 0, k, 0, -((d0 + CH) % P)])); t2.fillStyle = pat; t2.fillRect(0, 0, W, CH);
        m2.putImageData(new ImageData(m, cw, chh), 0, 0); t2.globalCompositeOperation = 'destination-in'; t2.imageSmoothingEnabled = true; t2.drawImage(mc, 0, 0, cw * cell, chh * cell);
        x.globalAlpha = 0.92; x.drawImage(tc, 0, 0, W, CH); x.globalAlpha = 1;
      }
    }
    const hAt = (px, py) => { const xx = clamp(Math.round(px / cell), 0, cw - 1), yy = clamp(Math.round(py / cell), 0, chh - 1); return hmap[yy * cw + xx]; };
    const r = makeRng((this.seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0), seg = this.seg(d0 + CH / 2), S = SEGS[seg.type];
    // 海浪、浪花线
    x.lineWidth = 1;
    for (let k = 0; k < 120; k++) { const px = r() * W, py = r() * CH, h = hAt(px, py); if (h >= -0.02) continue; const len = (4 + r() * 9) * u; x.strokeStyle = `rgba(200,240,255,${0.12 + r() * 0.25})`; x.beginPath(); x.arc(px, py + len, len, -Math.PI * 0.72, -Math.PI * 0.28); x.stroke(); }
    for (let k = 0; k < 500; k++) { const px = r() * W, py = r() * CH, h = hAt(px, py); if (h > -0.03 && h < 0.0) { x.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.35})`; x.fillRect(px, py, 2 * u, 1.2 * u); } }
    // 树林 / 沙丘 / 雪松
    const forest = S.forest ?? (S.sand || S.snow ? 0 : 0.45);
    for (let k = 0; k < 520; k++) {
      const px = r() * W, py = r() * CH, h = hAt(px, py); if (h < 0.1) continue;
      const f = this.n2(px / (60 * u), (d0 + CH - py) / (60 * u));
      if (S.snow) { if (f > 0.25 && r() < 0.4) { x.fillStyle = 'rgba(20,50,40,0.85)'; x.beginPath(); x.moveTo(px, py - 5 * u); x.lineTo(px + 3.2 * u, py + 3 * u); x.lineTo(px - 3.2 * u, py + 3 * u); x.fill(); } continue; }
      if (S.sand) { if (r() < 0.12) { x.strokeStyle = 'rgba(120,80,30,0.25)'; x.lineWidth = 1.5 * u; x.beginPath(); x.arc(px, py + 10 * u, 12 * u, -Math.PI * 0.8, -Math.PI * 0.2); x.stroke(); } continue; }
      if (kit && f > 0.55 - forest * 0.6) { if (r() < 0.22) { const id = r.pick(['DC1-01', 'DC1-02', 'DC1-03']), im = kit.img[id], k = u * K4 * r.range(0.75, 1.15); x.save(); x.translate(px, py); x.rotate(r() * 6.28); x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowOffsetX = 2 * u; x.shadowOffsetY = 3 * u; x.shadowBlur = 2 * u; x.drawImage(im, -im.naturalWidth * k / 2, -im.naturalHeight * k / 2, im.naturalWidth * k, im.naturalHeight * k); x.restore(); } continue; }
      if (f > 0.55 - forest * 0.6) { const rr = (2.5 + r() * 2.5) * u; x.fillStyle = 'rgba(0,0,0,0.25)'; x.beginPath(); x.arc(px + 1.5 * u, py + 2 * u, rr, 0, 7); x.fill(); x.fillStyle = r() < 0.5 ? '#2b5a23' : '#356b2a'; x.beginPath(); x.arc(px, py, rr, 0, 7); x.fill(); x.fillStyle = 'rgba(160,220,120,0.25)'; x.beginPath(); x.arc(px - rr * 0.3, py - rr * 0.3, rr * 0.45, 0, 7); x.fill(); }
    }
    // 建筑群
    const out = { canvas: cv, i, d0, emit: [], spawns: [], seg: seg.type };
    const list = SITES[seg.type];
    if (list && r() < (S.site ?? 0)) {
      const n = seg.type === 'city' ? 2 : 1;
      for (let k = 0; k < n; k++) { const kind = r.pick(list); new Site(x, r, u, W, CH, hAt, out, seg).build(kind); }
    }
    // 海上：偶尔一艘敌舰（可击毁的地面目标）
    if ((seg.type === 'sea' || seg.type === 'islands') && r() < 0.45) new Site(x, r, u, W, CH, hAt, out, seg).build('ship');
    // 地面敌人：块内坐标 → 世界距离
    for (const s of out.spawns) s.d = d0 + CH - s.y;
    for (const e of out.emit) e.d = d0 + CH - e.y;
    return out;
  }
}

// ---------- 建筑模块 + 建筑群规则 ----------
const ROOF = ['#7d8088', '#8a5a44', '#5d6f7d', '#6f7d5a', '#9a8f78', '#56606e', '#a0705a'];
class Site {
  constructor(x, r, u, W, CH, hAt, out, seg) { Object.assign(this, { x, r, u, W, CH, hAt, out, seg }); }
  land(cx, cy, w, h) { for (const [a, b] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) if (this.hAt(cx + a * w, cy + b * h) < 0.1) return false; return true; }
  find(w, h, tries = 40) { const { r, W, CH } = this; for (let k = 0; k < tries; k++) { const cx = r.range(w / 2 + 6, W - w / 2 - 6), cy = r.range(h / 2 + 8, CH - h / 2 - 8); if (this.land(cx, cy, w, h)) return [cx, cy]; } return null; }
  shadow(fn, dx = 3, dy = 4) { const x = this.x; x.save(); x.translate(dx * this.u, dy * this.u); x.fillStyle = 'rgba(0,0,0,0.32)'; fn(); x.fill(); x.restore(); }
  pad(cx, cy, w, h, col = '#8c8a80') { const x = this.x; x.fillStyle = col; x.fillRect(cx - w / 2, cy - h / 2, w, h); x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 1; x.strokeRect(cx - w / 2, cy - h / 2, w, h); }
  // 手绘模块：按框等比缩放、居中，加投影；没有手绘就返回 false 走程序绘制
  img(id, cx, cy, w, h, rot = 0, fit = true) {
    const kit = getKit(), im = kit && kit.img[id]; if (!im) return false; const x = this.x, u = this.u;
    const iw = im.naturalWidth, ih = im.naturalHeight, k = fit ? Math.min(w / iw, h / ih) : u * K4;
    x.save(); x.translate(cx, cy); x.rotate(rot); x.shadowColor = 'rgba(0,0,0,0.38)'; x.shadowOffsetX = 3 * u; x.shadowOffsetY = 4 * u; x.shadowBlur = 2 * u;
    x.drawImage(im, -iw * k / 2, -ih * k / 2, iw * k, ih * k); x.restore(); return true;
  }
  // 厂房：平顶 / 锯齿顶 / 人字顶
  building(cx, cy, w, h, style = 0, col = this.r.pick(ROOF)) {
    const id = this.seg.type === 'city' || style === 3 ? 'B17-1' : style === 1 ? 'B01-1' : style === 0 ? 'B02-1' : null; // 人字顶暂无手绘
    if (id && this.img(id, cx, cy, w, h, this.r() < 0.5 ? 0 : Math.PI)) return;
    const x = this.x, u = this.u, tall = (style === 3 ? 9 : 4) * u;
    this.shadow(() => { x.beginPath(); x.rect(cx - w / 2, cy - h / 2, w + tall * 0.4, h + tall * 0.4); }, tall * 0.5 / u, tall * 0.6 / u);
    x.fillStyle = col; x.fillRect(cx - w / 2, cy - h / 2, w, h); x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 1; x.strokeRect(cx - w / 2, cy - h / 2, w, h);
    if (style === 1) { x.strokeStyle = 'rgba(0,0,0,0.35)'; for (let y = cy - h / 2 + 5 * u; y < cy + h / 2; y += 6 * u) { x.beginPath(); x.moveTo(cx - w / 2, y); x.lineTo(cx + w / 2, y); x.stroke(); } x.fillStyle = 'rgba(255,255,255,0.12)'; for (let y = cy - h / 2 + 1; y < cy + h / 2; y += 6 * u) x.fillRect(cx - w / 2, y, w, 2 * u); }
    else if (style === 2) { x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(cx - w / 2, cy - h / 2, w / 2, h); x.strokeStyle = 'rgba(0,0,0,0.35)'; x.beginPath(); x.moveTo(cx, cy - h / 2); x.lineTo(cx, cy + h / 2); x.stroke(); }
    else { x.fillStyle = 'rgba(0,0,0,0.2)'; for (let k = 0; k < 3; k++) x.fillRect(cx - w / 2 + this.r() * (w - 6 * u), cy - h / 2 + this.r() * (h - 5 * u), 5 * u, 4 * u); }
  }
  tank(cx, cy, rr, col = '#c9ccd2') { if (this.img('B04-1', cx, cy, rr * 2.2, rr * 2.2)) return; const x = this.x; this.shadow(() => { x.beginPath(); x.arc(cx, cy, rr, 0, 7); }); const g = x.createRadialGradient(cx - rr * 0.4, cy - rr * 0.4, 1, cx, cy, rr); g.addColorStop(0, '#fff'); g.addColorStop(0.4, col); g.addColorStop(1, '#5a5d66'); x.fillStyle = g; x.beginPath(); x.arc(cx, cy, rr, 0, 7); x.fill(); x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 1; x.stroke(); x.beginPath(); x.arc(cx, cy, rr * 0.55, 0, 7); x.stroke(); }
  chimney(cx, cy) { const x = this.x, u = this.u; this.shadow(() => { x.beginPath(); x.rect(cx - 3 * u, cy - 3 * u, 14 * u, 6 * u); }, 2, 2); x.fillStyle = '#7a5a48'; x.beginPath(); x.arc(cx, cy, 4 * u, 0, 7); x.fill(); x.fillStyle = '#1a1a1a'; x.beginPath(); x.arc(cx, cy, 2.4 * u, 0, 7); x.fill(); x.fillStyle = '#d33'; x.fillRect(cx - 4 * u, cy - 1 * u, 8 * u, 1.4 * u); this.out.emit.push({ x: cx, y: cy, kind: 'smoke' }); }
  road(x0, y0, x1, y1, w = 7) { const x = this.x, u = this.u; x.strokeStyle = '#4a4a48'; x.lineWidth = w * u; x.lineCap = 'butt'; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke(); x.strokeStyle = 'rgba(255,240,180,0.5)'; x.lineWidth = 0.8 * u; x.setLineDash([4 * u, 4 * u]); x.stroke(); x.setLineDash([]); }
  hangar(cx, cy, w, h) { if (this.img('B07-1', cx, cy, w * 1.15, h * 1.15)) return; const x = this.x, u = this.u; this.shadow(() => { x.beginPath(); x.roundRect(cx - w / 2, cy - h / 2, w, h, w * 0.4); }, 4, 5); const g = x.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0); g.addColorStop(0, '#4f5a48'); g.addColorStop(0.5, '#a9b19a'); g.addColorStop(1, '#4f5a48'); x.fillStyle = g; x.beginPath(); x.roundRect(cx - w / 2, cy - h / 2, w, h, w * 0.4); x.fill(); x.strokeStyle = 'rgba(0,0,0,0.4)'; x.lineWidth = 1; x.stroke(); for (let y = cy - h / 2 + 4 * u; y < cy + h / 2; y += 5 * u) { x.beginPath(); x.moveTo(cx - w / 2 + 2, y); x.lineTo(cx + w / 2 - 2, y); x.stroke(); } }
  runway(cx, cy, w, len) {
    const kit = getKit(); if (kit && kit.img['B11-2']) { // 起点 + 中段若干 + 终点，中段纵向重复
      const x = this.x, sh = w * 256 / 104, n = Math.max(1, Math.round(len / sh) - 2), y0 = cy - (n + 2) * sh / 2;
      ['B11-1', ...Array(n).fill('B11-2'), 'B11-3'].forEach((id, i) => x.drawImage(kit.img[id], cx - w / 2, y0 + i * sh, w, sh + 0.5)); return;
    }
    const x = this.x, u = this.u; x.fillStyle = '#3d3f42'; x.fillRect(cx - w / 2, cy - len / 2, w, len); x.fillStyle = 'rgba(255,255,255,0.75)'; for (let y = cy - len / 2 + 10 * u; y < cy + len / 2 - 10 * u; y += 14 * u) x.fillRect(cx - 0.8 * u, y, 1.6 * u, 7 * u); for (const s of [-1, 1]) for (let k = 0; k < 4; k++) x.fillRect(cx + s * (w / 2 - 4 * u) - 1, cy + s * (len / 2 - 8 * u) - k * 0 - 3 * u, 2 * u, 6 * u); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(cx - w / 2, cy - len / 2, 1.5 * u, len); x.fillRect(cx + w / 2 - 1.5 * u, cy - len / 2, 1.5 * u, len); }
  radar(cx, cy) { const x = this.x, u = this.u; this.pad(cx, cy, 16 * u, 16 * u); x.fillStyle = '#e8eaee'; x.beginPath(); x.ellipse(cx, cy, 7 * u, 4 * u, -0.5, 0, 7); x.fill(); x.strokeStyle = '#333'; x.stroke(); x.fillStyle = '#d33'; x.beginPath(); x.arc(cx, cy, 1.5 * u, 0, 7); x.fill(); }
  heli(cx, cy) { const x = this.x, u = this.u; x.fillStyle = '#55585e'; x.beginPath(); x.arc(cx, cy, 10 * u, 0, 7); x.fill(); x.strokeStyle = '#ffd84a'; x.lineWidth = 1.2 * u; x.stroke(); x.fillStyle = '#fff'; x.font = `bold ${10 * u}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('H', cx, cy + 0.5); }
  containers(cx, cy, cols, rows) { if (this.img('B13-1', cx, cy, cols * 6 * this.u, Math.max(rows * 13, 18) * this.u)) return; const x = this.x, u = this.u, C = ['#c0392b', '#2471a3', '#d4ac0d', '#239b56', '#ca6f1e', '#7d3c98']; for (let a = 0; a < cols; a++) for (let b = 0; b < rows; b++) { const px = cx + (a - cols / 2) * 5 * u, py = cy + (b - rows / 2) * 12 * u; x.fillStyle = this.r.pick(C); x.fillRect(px, py, 4.4 * u, 11 * u); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(px + 3.4 * u, py, 1 * u, 11 * u); } }
  plane(cx, cy, rot) { const x = this.x, u = this.u; x.save(); x.translate(cx, cy); x.rotate(rot); x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(-1 + 2 * u, -8 * u + 3 * u, 2 * u, 16 * u); x.fillStyle = '#9aa0a8'; x.fillRect(-1.2 * u, -8 * u, 2.4 * u, 16 * u); x.fillRect(-8 * u, -1 * u, 16 * u, 3 * u); x.fillRect(-3.5 * u, 6 * u, 7 * u, 1.6 * u); x.restore(); }
  tent(cx, cy) { const x = this.x, u = this.u; x.fillStyle = '#5c6440'; x.fillRect(cx - 5 * u, cy - 4 * u, 10 * u, 8 * u); x.strokeStyle = 'rgba(0,0,0,0.4)'; x.lineWidth = 1; x.beginPath(); x.moveTo(cx - 5 * u, cy); x.lineTo(cx + 5 * u, cy); x.stroke(); }
  pump(cx, cy) { const x = this.x, u = this.u; x.strokeStyle = '#222'; x.lineWidth = 2 * u; x.beginPath(); x.moveTo(cx - 6 * u, cy); x.lineTo(cx + 6 * u, cy - 2 * u); x.stroke(); x.fillStyle = '#d4a017'; x.fillRect(cx - 7 * u, cy - 2 * u, 4 * u, 4 * u); }
  fence(cx, cy, w, h) { const x = this.x; x.strokeStyle = 'rgba(220,220,200,0.45)'; x.lineWidth = 1; x.setLineDash([2 * this.u, 2 * this.u]); x.strokeRect(cx - w / 2, cy - h / 2, w, h); x.setLineDash([]); }
  // 地面敌人的底座画进地图里；炮塔本体由战场单独绘制（可旋转、可击毁）
  gun(cx, cy, kind) { const x = this.x, u = this.u; if ((kind === 'aa' && this.img('GE1-base', cx, cy, 0, 0, 0, false)) || (kind === 'tank' && this.img('GE3-base', cx, cy, 0, 0, this.r() * 6.28, false))) { this.out.spawns.push({ x: cx, y: cy, kind }); return; } if (kind === 'tank') { x.fillStyle = 'rgba(0,0,0,0.3)'; x.fillRect(cx - 7 * u + 2, cy - 9 * u + 3, 14 * u, 18 * u); x.fillStyle = '#4a5236'; x.fillRect(cx - 7 * u, cy - 9 * u, 14 * u, 18 * u); x.fillStyle = '#222'; x.fillRect(cx - 7 * u, cy - 9 * u, 3 * u, 18 * u); x.fillRect(cx + 4 * u, cy - 9 * u, 3 * u, 18 * u); } else { x.fillStyle = '#77776e'; x.beginPath(); x.arc(cx, cy, 10 * u, 0, 7); x.fill(); x.strokeStyle = 'rgba(0,0,0,0.5)'; x.stroke(); x.fillStyle = '#8b8b80'; for (let a = 0; a < 6; a++) { x.fillRect(cx + Math.cos(a) * 11 * u - 2 * u, cy + Math.sin(a) * 11 * u - 1.5 * u, 4 * u, 3 * u); } } this.out.spawns.push({ x: cx, y: cy, kind }); }

  build(kind) {
    const { r, u, W, CH } = this;
    if (kind === 'factory') {
      const w = r.range(150, 210) * u, h = r.range(150, 220) * u, p = this.find(w, h); if (!p) return; const [cx, cy] = p;
      this.pad(cx, cy, w, h, '#77746a'); this.fence(cx, cy, w + 8 * u, h + 8 * u); this.road(cx - w / 2 - 30 * u, cy, cx + w / 2 + 30 * u, cy);
      const halls = r.int(2, 3); for (let k = 0; k < halls; k++) this.building(cx - w / 4 + (k % 2) * w / 2.2, cy - h / 4 + Math.floor(k / 2) * h / 2, r.range(48, 70) * u, r.range(50, 80) * u, 1);
      for (let k = 0; k < r.int(2, 5); k++) this.tank(cx + r.range(-w / 2.6, w / 2.6), cy + h / 3.2 + r.range(-8, 8) * u, r.range(7, 11) * u);
      for (let k = 0; k < r.int(1, 3); k++) this.chimney(cx + r.range(-w / 3, w / 3), cy + r.range(-h / 3, -h / 6));
      this.gun(cx + w / 2 - 12 * u, cy - h / 2 + 12 * u, 'aa'); if (r.chance(0.6)) this.gun(cx - w / 2 + 12 * u, cy + h / 2 - 12 * u, r.chance(0.5) ? 'aa' : 'sam');
    } else if (kind === 'airbase') {
      const w = r.range(150, 190) * u, h = Math.min(CH - 30 * u, r.range(260, 320) * u), p = this.find(w, h); if (!p) return; const [cx, cy] = p, rx = cx + r.range(-1, 1) * w * 0.15;
      this.runway(rx, cy, 26 * u, h); this.road(rx + 13 * u, cy - h / 3, rx + 50 * u, cy - h / 3, 6);
      for (let k = 0; k < r.int(2, 3); k++) this.hangar(rx + 60 * u, cy - h / 3 + k * 38 * u, 34 * u, 30 * u);
      this.building(rx - 40 * u, cy + h / 4, 18 * u, 18 * u, 3, '#c9c4b0'); this.radar(rx - 42 * u, cy - h / 5);
      for (let k = 0; k < r.int(2, 4); k++) this.plane(rx + r.range(30, 50) * u, cy + h / 6 + k * 22 * u, Math.PI / 2);
      this.gun(rx - 45 * u, cy, 'sam'); this.gun(rx + 55 * u, cy + h / 2 - 20 * u, 'aa');
    } else if (kind === 'port') {
      // 找海岸线：中间一行从陆地一侧往海里扫
      const side = this.seg.side, cy = r.range(90 * u, CH - 90 * u); let sx = null;
      for (let k = 0; k < 60; k++) { const px = side ? W - k * W / 60 : k * W / 60; if (this.hAt(px, cy) < 0.02) { sx = px; break; } }
      if (sx == null) return; const dir = side ? -1 : 1;
      for (let k = 0; k < 3; k++) { const py = cy - 60 * u + k * 60 * u; this.pad(sx + dir * 30 * u, py, 60 * u, 12 * u, '#9a948a'); this.containers(sx - dir * 40 * u, py, 4, 1); if (r.chance(0.6)) this.build_ship(sx + dir * 30 * u, py + 18 * u, Math.PI / 2 * dir); }
      this.building(sx - dir * 85 * u, cy - 40 * u, 40 * u, 60 * u, 2); this.building(sx - dir * 85 * u, cy + 40 * u, 40 * u, 50 * u, 1);
      for (let k = 0; k < 2; k++) { const px = sx - dir * 8 * u, py = cy - 30 * u + k * 60 * u; this.x.strokeStyle = '#e8b030'; this.x.lineWidth = 2.5 * u; this.x.beginPath(); this.x.moveTo(px, py); this.x.lineTo(px + dir * 34 * u, py - 6 * u); this.x.stroke(); }
      this.gun(sx - dir * 120 * u, cy, 'aa');
    } else if (kind === 'city') {
      const w = r.range(170, 240) * u, h = r.range(150, 220) * u, p = this.find(w, h); if (!p) return; const [cx, cy] = p, bs = r.range(34, 46) * u;
      this.pad(cx, cy, w, h, '#6d6e6a');
      for (let gx = cx - w / 2; gx < cx + w / 2 - bs * 0.6; gx += bs) for (let gy = cy - h / 2; gy < cy + h / 2 - bs * 0.6; gy += bs) {
        if (r.chance(0.12)) { this.x.fillStyle = '#3f7a35'; this.x.fillRect(gx + 3 * u, gy + 3 * u, bs - 6 * u, bs - 6 * u); continue; }
        const n = r.int(1, 2); for (let k = 0; k < n; k++) this.building(gx + bs / 2 + (n > 1 ? (k - 0.5) * bs * 0.45 : 0), gy + bs / 2, (n > 1 ? bs * 0.4 : bs * 0.7), bs * r.range(0.5, 0.75), r.chance(0.3) ? 3 : 0);
      }
      this.x.strokeStyle = '#3c3c3a'; this.x.lineWidth = 3 * u; for (let gx = cx - w / 2; gx <= cx + w / 2; gx += bs) { this.x.beginPath(); this.x.moveTo(gx, cy - h / 2); this.x.lineTo(gx, cy + h / 2); this.x.stroke(); }
      if (r.chance(0.5)) this.heli(cx + w / 2 - 16 * u, cy - h / 2 + 16 * u); if (r.chance(0.6)) this.gun(cx, cy, 'aa');
    } else if (kind === 'oil') {
      const w = r.range(140, 200) * u, h = r.range(120, 180) * u, p = this.find(w, h); if (!p) return; const [cx, cy] = p;
      this.fence(cx, cy, w, h); const rr = r.range(9, 13) * u;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 2; b++) this.tank(cx - w / 4 + a * rr * 2.6, cy - h / 4 + b * rr * 2.6, rr, r.pick(['#d8d8d0', '#c9b88a', '#b8c0c8']));
      for (let k = 0; k < r.int(3, 6); k++) this.pump(cx + r.range(-w / 2.5, w / 2.5), cy + r.range(h / 8, h / 2.5));
      const fx = cx + w / 2 - 14 * u, fy = cy - h / 2 + 14 * u; this.x.fillStyle = '#333'; this.x.beginPath(); this.x.arc(fx, fy, 3 * u, 0, 7); this.x.fill(); this.out.emit.push({ x: fx, y: fy, kind: 'fire' });
      this.gun(cx - w / 2 + 14 * u, cy + h / 2 - 14 * u, 'aa');
    } else if (kind === 'camp') {
      const w = r.range(110, 150) * u, h = r.range(90, 130) * u, p = this.find(w, h); if (!p) return; const [cx, cy] = p;
      this.fence(cx, cy, w, h); for (let a = 0; a < 3; a++) for (let b = 0; b < 2; b++) this.tent(cx - w / 3 + a * 16 * u, cy - h / 4 + b * 14 * u);
      this.building(cx + w / 4, cy - h / 5, 30 * u, 22 * u, 2, '#6f7d5a'); this.heli(cx + w / 4, cy + h / 4);
      for (let k = 0; k < r.int(1, 3); k++) this.gun(cx + r.range(-w / 3, w / 3), cy + h / 3 - k * 10 * u, 'tank');
    } else if (kind === 'radar') { const p = this.find(60 * u, 60 * u); if (!p) return; this.radar(p[0], p[1]); this.gun(p[0] + 22 * u, p[1] + 18 * u, 'sam'); }
    else if (kind === 'farm') { const p = this.find(140 * u, 100 * u); if (!p) return; const [cx, cy] = p; for (let k = 0; k < 5; k++) { this.x.fillStyle = r.pick(['#8a9a4a', '#b0a04a', '#6a8a3a', '#a08a5a']); this.x.fillRect(cx - 70 * u + k * 28 * u, cy - 50 * u, 26 * u, 100 * u); } this.building(cx + 80 * u, cy, 20 * u, 16 * u, 2, '#a0705a'); }
    else if (kind === 'ship') { for (let k = 0; k < 20; k++) { const px = r.range(40, W - 40) * 1, py = r.range(40, CH - 40); if (this.hAt(px, py) < -0.15 && this.hAt(px, py - 40 * u) < -0.15 && this.hAt(px, py + 40 * u) < -0.15) { this.build_ship(px, py, 0, true); return; } } }
  }
  build_ship(cx, cy, rot, armed) {
    const x = this.x, u = this.u, L = (armed ? 80 : 50) * u, w = (armed ? 16 : 12) * u;
    x.save(); x.translate(cx, cy); x.rotate(rot);
    x.strokeStyle = 'rgba(255,255,255,0.35)'; x.lineWidth = 2 * u; x.beginPath(); x.moveTo(-w * 0.6, L / 2 + 4 * u); x.lineTo(0, L / 2 + 30 * u); x.lineTo(w * 0.6, L / 2 + 4 * u); x.stroke();
    x.fillStyle = 'rgba(0,0,0,0.3)'; x.beginPath(); x.moveTo(2 * u, -L / 2 + 4 * u); x.lineTo(w / 2 + 2 * u, -L / 4 + 4 * u); x.lineTo(w / 2 + 2 * u, L / 2 + 4 * u); x.lineTo(-w / 2 + 2 * u, L / 2 + 4 * u); x.lineTo(-w / 2 + 2 * u, -L / 4 + 4 * u); x.fill();
    x.fillStyle = armed ? '#5a5f68' : '#8a3a2a'; x.beginPath(); x.moveTo(0, -L / 2); x.lineTo(w / 2, -L / 4); x.lineTo(w / 2, L / 2); x.lineTo(-w / 2, L / 2); x.lineTo(-w / 2, -L / 4); x.closePath(); x.fill(); x.strokeStyle = '#111'; x.lineWidth = 1; x.stroke();
    x.fillStyle = '#c8c8c0'; x.fillRect(-w * 0.3, L * 0.05, w * 0.6, L * 0.2);
    x.restore();
    if (armed) { for (const t of [-0.25, 0.3]) this.out.spawns.push({ x: cx, y: cy + t * L, kind: 'naval' }); }
  }
}
