// 盘口城墙 / 箭塔 / 战场遗留 / 攻城部队 / 城堡受损 —— WebGL 绘制（由 battle-gl.js 调用，素材见 assets/fort/，打包脚本 tools/fort/pack_fort.py）
// 全部由真实行情驱动：
//   城墙 ← 盘口里的大额挂单墙（walls.js）：离现价越近越靠前线；被主动成交吃掉 → 倒塌；没被碰到就消失 → 撤墙虚影
//   战场遗留 ← 阵亡、落箭、法球 / 龙焰 / 陨石落点、胜负，一直留在地上，每天零点清场；开页时用当天分钟 K 线预铺
//   攻城部队 ← 近 1 小时涨跌：持续上涨 → 人族推攻城锤、扛云梯去攻兽族要塞；持续下跌 → 兽族拉投石车、赶巨兽攻人族城堡
//   城堡受损 ← 24 小时涨跌：跌得越多人族城堡越残破（涨 → 兽族要塞），跌穿阈值 → 城破
import { clamp, lerp, rand, TAU } from './battle.js?v=cbb3f808';
import { t as tr, fmtUsd } from './i18n.js?v=cbb3f808';

const FORT_V = '1', BASE = './assets/fort/';
const SOLD = 44; // 士兵站立时的像素高度（scaleAt=1、us=1）
const WALL_K = 0.62; // 城墙整体缩放（素材标注的「几个士兵高」× 这个系数）
const loadImg = (src) => new Promise((res, rej) => { const im = new Image(); im.decoding = 'async'; im.onload = () => (im.naturalWidth ? res(im) : rej(new Error('empty'))); im.onerror = rej; im.src = src; });
const mix = (a, b, k) => { const f = (s) => Math.round(lerp((a >> s) & 255, (b >> s) & 255, k)); return (f(16) << 16) | (f(8) << 8) | f(0); };
const mul = (a, b) => ((((a >> 16) * (b >> 16)) / 255) << 16) | (((((a >> 8) & 255) * ((b >> 8) & 255)) / 255) << 8) | (((a & 255) * (b & 255)) / 255);
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const smooth = (k) => k * k * (3 - 2 * k);

// 城堡上的起火点（背景原图像素坐标）；城破后插白旗的位置
const FIRE_PTS = { blue: [[330, 205], [470, 300], [222, 282], [560, 330], [140, 300]], red: [[1060, 350], [1300, 330], [1150, 250], [1430, 345], [1215, 300]] };
// 攻城路线（原图坐标）：人族从城堡台阶口出发去兽族城门，兽族从魔塔城门出发去人族城堡
const GATE = { blue: 548, red: 1150 };
const SIEGE = {
  blue: [{ u: 'ram', stop: 1112, act: 'strike', every: 2.4 }, { u: 'ladder', stop: 1060, act: 'raise' }, { u: 'ram', stop: 1088, act: 'strike', every: 2.9 }],
  red: [{ u: 'catapult', stop: 790, act: 'fire', every: 3.6 }, { u: 'beast', stop: 592, act: 'strike', every: 2.2 }, { u: 'catapult', stop: 840, act: 'fire', every: 4.2 }],
};
const SIEGE_H = { ram: 2.2, ladder: 2.4, catapult: 2.3, beast: 2.6 }; // 攻城部队的高度 = 远处行军小兵的几倍
const DEBRIS = { 'W-H1': ['D1'], 'W-H2': ['D2'], 'W-H3': ['D2'], 'W-O1': ['D1'], 'W-O2': ['D3'], 'W-O3': ['D4', 'D3'] };

// ---------- 场景 / 素材 ----------
export function fortScene(b) {
  const P = b.P, L = b.L, pool = b._pool;
  L.units.sortableChildren = true; // 城墙、箭塔和士兵按脚底 y 排前后
  const F = b.fort = { tex: {}, walls: new Map(), mem: [], memQ: [], sg: [], sgCool: 0, stones: [], hitFires: [],
    cas: { blue: { lvl: 0, from: 0, to: 0, f: 1, d: 0 }, red: { lvl: 0, from: 0, to: 0, f: 1, d: 0 } }, flagP: { blue: [0, 0, 0, 0], red: [0, 0, 0, 0] }, white: { blue: 0, red: 0 } };
  b.pl.walls = pool(L.units, P.Texture.EMPTY); b.pl.chunks = pool(L.debris, P.Texture.EMPTY);
  F.memSp = new P.Sprite(P.Texture.EMPTY); F.memSp.visible = false; L.memory.addChild(F.memSp);
  b.pl.siege = pool(L.memory, P.Texture.EMPTY); b.pl.siegeFx = pool(L.memory, b.tx.fire, 'add'); // 攻城部队画在地平线薄雾之上，远处也看得清
  F.stampC = new P.Container();
  const E = () => { const s = new P.Sprite(P.Texture.EMPTY); s.visible = false; L.far.addChild(s); return s; };
  F.ov = { castleN: E(), castleD: E(), fortN: E(), fortD: E() }; // 受损版城堡的渐变层（叠在原城堡上）
}
async function atlas(b, name, frames, mip = true) {
  const P = b.P, im = await loadImg(`${BASE}${name}.webp?v=${FORT_V}`);
  const lv = mip ? Math.floor(Math.log2(Math.max(im.naturalWidth, im.naturalHeight))) + 1 : 1;
  const src = P.Texture.from(mip ? { resource: im, autoGenerateMipmaps: true, mipLevelCount: lv, scaleMode: 'linear' } : im, true).source;
  if (mip) { src.style.mipmapFilter = 'linear'; src.style.maxAnisotropy = 4; }
  const T = { src }; for (const [k, f] of Object.entries(frames)) T[k] = new P.Texture({ source: src, frame: new P.Rectangle(f[0], f[1], f[2], f[3]) });
  return T;
}
export async function loadFort(b) {
  const F = b.fort, m = F.meta = await fetch(`${BASE}fort.json?v=${FORT_V}`).then((r) => r.json());
  F.tex.walls = await atlas(b, 'walls', m.walls.frames);
  F.tex.ground = await atlas(b, 'ground', m.ground.frames);
  if (F.memQ.length || F.mem.length) F.memDirty = true;
}
function need(b, what) { // 攻城部队、城堡受损图用到时才下载
  const F = b.fort; if (!F.meta || F['ld_' + what]) return; F['ld_' + what] = true;
  const m = F.meta, P = b.P;
  if (what === 'siege') {
    const fr = {}; for (const [u, d] of Object.entries(m.siege.units)) for (const [c, cl] of Object.entries(d.clips)) for (let i = 0; i < cl.n; i++) fr[`${u}-${c}-${i}`] = [i * (d.cw + 3), d.y + cl.row * (d.ch + 3), d.cw, d.ch];
    fr.stone = m.siege.stone;
    atlas(b, 'siege', fr).then((T) => { F.tex.siege = T; }).catch((e) => { console.warn('攻城素材加载失败', e); });
  } else if (what === 'dmg') {
    for (const v of ['day', 'night']) atlas(b, 'dmg_' + v, m.dmg[v], false).then((T) => { (F.tex.dmg ||= {})[v] = T; }).catch((e) => console.warn('城堡受损图加载失败', e));
  }
}

// ---------- 盘口城墙 ----------
const material = (V) => `W-${V.side === 'blue' ? 'H' : 'O'}${V.tier}`;
function wallRows(b, V) { return V.rows.map((f, i) => { const y = lerp(b.laneTop, b.laneBot, f); return { y, sc: b.scaleAt(y), xo: V.xo[i] }; }); }
function newWall(b, w) {
  const R = rng(hash(w.id)), n = w.tier === 3 ? 3 : 2, rows = [], xo = []; // 大墙三段、其余两段，沿前线由远到近排开
  for (let i = 0; i < n; i++) { rows.push(clamp((i + 0.5) / n + (R() - 0.5) * 0.12, 0.04, 0.96)); xo.push((R() - 0.5) * 16); }
  return { id: w.id, side: w.side, tier: w.tier, d: w.d, dmg: 0, usd: w.usd, st: 'up', born: b.rt || 0, rows, xo, x: null, cool: rand(0.5, 1.5), shotT: -9, look: 'a', R };
}
export function wallEvent(b, e) {
  const F = b.fort, V = F && F.walls.get(e.id); if (!V || V.st !== 'up' || V.x == null) return false;
  V.st = e.type; V.endT = b.rt || 0; V.usd = e.usd;
  const dir = V.side === 'blue' ? -1 : 1, us = b.us, rows = wallRows(b, V), foe = V.side === 'blue' ? 'red' : 'blue';
  const top = rows[0].y - SOLD * rows[0].sc * us * 1.6;
  if (e.type === 'eaten') { // 倒塌：碎块飞向己方后方、尘土、震屏
    const T = F.tex.walls, deb = DEBRIS[material(V)].flatMap((k) => F.meta.walls.debris[k]);
    for (const r of rows) {
      const h = SOLD * r.sc * us * 1.2, n = b.q === 0 ? 5 : 9;
      for (let i = 0; i < n; i++) {
        const tex = T[deb[(Math.random() * deb.length) | 0]], s = rand(0.35, 0.6) * r.sc * us;
        b.parts.push({ type: 'chunk', tex, x: V.x + r.xo + rand(-30, 30) * r.sc, y: r.y - rand(0.2, 0.9) * h, vx: dir * rand(30, 170) * r.sc + rand(-30, 30), vy: -rand(90, 240), life: rand(1.6, 2.4), max: 2.4, s, rot: rand(0, TAU), vr: rand(-9, 9), gy: r.y + rand(-4, 6) });
      }
      for (let i = 0; i < 5; i++) b._smoke(V.x + r.xo + rand(-26, 26) * r.sc, r.y - rand(0, h * 0.6), rand(12, 22) * r.sc, rand(-20, 20) + dir * 10, rand(-30, -8), rand(1.6, 2.8));
      b.rings.push({ x: V.x + r.xo, y: r.y, r: 6, max: 50 * r.sc, life: 0.6, t: 0, col: [255, 220, 170] });
    }
    b.shake = Math.max(b.shake, 4 + V.tier * 2.5);
    b.texts.push({ x: V.x, y: top, vx: 0, txt: tr('wallFall', V.side === 'blue') + ' -' + fmtUsd(e.usd), side: foe, life: 2.6, max: 2.6, lvl: 2 });
    if (V.side === 'blue' && Math.random() < 0.6) memStamp(b, 'G-F1', V.x + rand(-20, 20), rows[1].y + rand(-8, 8), 1, 0);
  } else { // 撤墙：化作虚影消失
    b.texts.push({ x: V.x, y: top, vx: 0, txt: tr('wallPull', V.side === 'blue') + ' ' + fmtUsd(e.usd), side: V.side, life: 2.2, max: 2.2, lvl: 1 });
    b.parts.push({ type: 'glow', spr: 'white', x: V.x, y: rows[1].y - 20 * rows[1].sc, vx: 0, vy: 0, life: 0.5, max: 0.5, size: 90 * rows[1].sc, add: true, grow: 0.8 });
  }
  return true;
}
export function drawWalls(b, dt) {
  const F = b.fort; if (!F || !F.tex.walls) return;
  const T = F.tex.walls, M = F.meta.walls, now = b.rt || 0, us = b.us, pl = b.pl, seen = new Set();
  for (const w of b.walls || []) {
    seen.add(w.id); let V = F.walls.get(w.id);
    if (!V) { if (w.st !== 'up') continue; V = newWall(b, w); F.walls.set(w.id, V); }
    if (V.st === 'up') { V.d = w.d; V.dmg = w.dmg; V.hot = w.hot; V.usd = w.usd; if (w.tier > V.tier) { V.tier = w.tier; V.grow = now; } }
  }
  for (const V of F.walls.values()) if (V.st === 'up' && !seen.has(V.id)) { V.st = 'fade'; V.endT = now; }
  const fx0 = b.W * clamp(0.5 + (b.front - 0.5) * 1.5, 0.15, 0.85), amb = mix(0xffffff, b.amb || 0xffffff, 0.45);
  for (const V of [...F.walls.values()]) {
    const dir = V.side === 'blue' ? -1 : 1, base = V.side === 'blue' ? b.baseL : b.baseR, age = now - V.born, end = V.endT != null ? now - V.endT : 0;
    // 城墙立起时按「离现价多远」定好位置，之后钉在地上不再移动（前线推过来 = 价格逼近这道墙）；按战场宽度的比例记，窗口缩放时跟着缩放
    if (V.u == null) {
      const gap = 16 * us + Math.pow(Math.min(V.d / 0.01, 1), 0.7) * Math.abs(fx0 - base) * 0.82;
      V.u = clamp((fx0 + dir * gap) / b.W, 0.06, 0.94);
    }
    V.x = V.u * b.W;
    let a = 1, rise = smooth(clamp(age / 0.7, 0, 1)), tint = amb, look = V.dmg >= 0.45 ? 'b' : 'a';
    if (V.st === 'eaten') { look = 'c'; rise = 1; a = end < 10 ? 1 : 1 - (end - 10) / 2; }
    else if (V.st === 'pulled') { a = 1 - end / 1.6; tint = mix(amb, 0x9fc0ff, clamp(end * 2, 0, 1)); }
    else if (V.st === 'fade') a = 1 - end / 0.8;
    if (a <= 0) { F.walls.delete(V.id); continue; }
    if (V.st === 'pulled') a *= 0.55 + 0.45 * Math.abs(Math.sin(end * 9)); // 虚影闪烁
    if (look !== V.look && V.st === 'up') { // 被打出裂缝：扬起一阵尘土
      for (const r of wallRows(b, V)) for (let i = 0; i < 3; i++) b._smoke(V.x + r.xo + rand(-20, 20) * r.sc, r.y - rand(5, 30) * r.sc, rand(8, 14) * r.sc);
    }
    V.look = look;
    const key = material(V), k = M.walls[key], tex = T[`${key}-${look}`];
    const rows = wallRows(b, V);
    for (const r of rows) {
      const S = k.soldiers * SOLD * r.sc * us * WALL_K / k.hA, s = pl.walls.get(tex);
      s.anchor.set(k.ax / tex.frame.width, k.ay / tex.frame.height);
      let x = V.x + r.xo * r.sc; if (V.hot && V.st === 'up') x += (Math.random() - 0.5) * 1.6;
      s.position.set(x, r.y - (V.st === 'pulled' ? end * 6 : 0)); s.scale.set(S, S * (0.25 + 0.75 * rise)); s.alpha = a * Math.min(1, age * 3);
      s.tint = tint; s.zIndex = r.y;
      if (age < 0.5 && Math.random() < 0.4) b._smoke(x + rand(-30, 30) * r.sc, r.y - 4, rand(8, 14) * r.sc, rand(-15, 15), rand(-18, -6), 1.2); // 拔地而起
      if (V.hot && V.st === 'up' && Math.random() < dt * 5) { // 正在被吃：墙面火花
        const h = k.hA * S;
        b.parts.push({ type: 'spark', x: x - dir * rand(10, 40) * r.sc, y: r.y - rand(0.25, 0.8) * h, vx: -dir * rand(-60, 30), vy: -rand(40, 140), life: rand(0.25, 0.5), max: 0.5, col: Math.random() < 0.5 ? '#ffd27a' : '#ffffff', w: 1.5 });
      }
    }
    if (V.tier === 3) drawTower(b, V, rows[0], look, a, tint, dt);
  }
}
// 箭塔（最大一档的墙后面）：塔顶弓兵持续朝前线放箭
function drawTower(b, V, r, look, a, tint, dt) {
  const F = b.fort, T = F.tex.walls, side = V.side, key = side === 'blue' ? 'T-H' : 'T-O', k = F.meta.walls.towers[key], tex = T[`${key}-${look}`];
  const dir = V.side === 'blue' ? -1 : 1, us = b.us, sc = r.sc * 0.96, x = V.x + dir * 34 * sc * us, y = r.y - 5 * r.sc;
  const S = 3.1 * SOLD * sc * us * WALL_K / k.hA, s = b.pl.walls.get(tex);
  s.anchor.set(k.ax / tex.frame.width, k.ay / tex.frame.height); s.position.set(x, y); s.scale.set(S, S * smooth(clamp((b.rt - V.born) / 0.9, 0, 1))); s.alpha = a; s.tint = tint; s.zIndex = y - 0.5;
  const U = b.units && b.units[side] && b.units[side].units.arc, ft = k.archer[look];
  if (!U || !ft || V.st !== 'up') return;
  const C = U.clips, sh = C.shoot || C.attack, ax = x + (ft[0] - k.ax) * S, ay = y + (ft[1] - k.ay) * S, K = (U.k || 0.42) * sc * us;
  const at = (b.rt || 0) - V.shotT, clip = sh && at < (sh.dur || 0.5) ? sh : (C.idle || C.walk), fi = clip === sh ? Math.min(clip.n - 1, (at / (sh.dur || 0.5) * clip.n) | 0) : ((((b.rt || 0) * 4) | 0) % clip.n);
  const u = b.pl.walls.get(clip.tex[fi]); u.anchor.set(U.ax, U.ay); u.position.set(ax, ay); u.scale.set(K * -dir, K); u.alpha = a; u.tint = b.uamb || 0xffffff; u.zIndex = y - 0.4;
  V.cool -= dt * Math.max(0.45, (b.activity && b.activity[side]) || 0);
  if (V.cool <= 0 && b.gl) {
    V.cool = rand(0.8, 1.6); V.shotT = b.rt || 0;
    const ty = rand(b.laneTop, b.laneBot), fx = b.frontX(ty);
    b._bullet(side, ax - dir * 10 * K, ay - 70 * K, fx - dir * rand(10, 110), ty - 18 * b.scaleAt(ty));
  }
}

// ---------- 战场遗留：所有痕迹画进一张贴图，一直留在地上 ----------
const MEM_MAX = 900;
const MEM_SIZE = { 'G-H1': 24, 'G-O1': 24, 'G-A1': 26, 'G-A2': 26, 'G-C1': 46, 'G-C2': 92, 'G-C3': 74, 'G-F1': 44 }; // 显示宽度（scaleAt=1）
export function memStamp(b, set, x, y, k = 1, vi = -1) {
  const F = b.fort; if (!F || !b.W) return;
  const n = (F.meta ? F.meta.ground.sets[set].length : set === 'G-H1' || set === 'G-O1' ? 5 : set.startsWith('G-A') ? 3 : 2);
  const rec = { set, vi: vi >= 0 ? vi : (Math.random() * n) | 0, u: x / b.W, v: (y - b.horizon) / (b.H - b.horizon), k: k * rand(0.85, 1.15), fl: Math.random() < 0.5 ? -1 : 1, a: rand(0.8, 1) };
  if (set.startsWith('G-A') || set === 'G-C3') rec.fl = set === 'G-A2' ? -1 : 1; // 箭杆朝来箭方向倾斜
  F.mem.push(rec); F.memQ.push(rec);
  if (F.mem.length > MEM_MAX) { F.mem.splice(0, 150); F.memDirty = true; }
}
export function memClear(b) { const F = b.fort; if (!F) return; F.mem = []; F.memQ = []; F.memDirty = true; }
// 开页时按当天的分钟 K 线把地面预铺上痕迹：成交越多的分钟留下越多，前线位置按当时 15 分钟涨跌估算；同一天同一组数据铺出来的一样
export function memSeed(b, bars, k = 1, day = '') {
  const F = b.fort; if (!F || !bars || bars.length < 3) return;
  const R = rng(hash(day + bars.length)), vs = bars.map((x) => x.v).sort((a, c) => a - c), med = vs[vs.length >> 1] || 1;
  let tot = 0; for (const x of bars) tot += Math.min(4, 0.35 * x.v / med);
  const f0 = Math.min(1, 380 / Math.max(tot, 1)), recs = [];
  const save = Math.random; Math.random = R; // memStamp 里的随机也用固定种子
  try {
    for (let i = 1; i < bars.length; i++) {
      const c = bars[i].c, r1 = (c / bars[i - 1].c - 1) * 100, r15 = (c / bars[Math.max(0, i - 15)].c - 1) * 100;
      const f = 0.5 + 0.35 * Math.tanh(r15 / (0.35 * k)), fx = b.W * clamp(0.5 + (f - 0.5) * 1.5, 0.15, 0.85);
      const vr = bars[i].v / med, lam = Math.min(4, 0.35 * vr) * f0;
      let n = 0; for (let L = Math.exp(-lam), p = R(); p > L; p *= R()) n++;
      const y = () => lerp(b.laneTop, b.laneBot, R()), g = () => (R() + R() + R() - 1.5) * b.W * 0.08;
      for (let j = 0; j < n; j++) {
        const q = R(), loser = R() < (r1 > 0 ? 0.65 : 0.35) ? 'red' : 'blue';
        if (q < 0.6) memStamp(b, loser === 'blue' ? 'G-H1' : 'G-O1', fx + g(), y());
        else if (q < 0.93) { const sh = R() < 0.5 ? 'blue' : 'red'; memStamp(b, sh === 'blue' ? 'G-A1' : 'G-A2', fx + g() + (sh === 'blue' ? 1 : -1) * R() * b.W * 0.1, y()); }
        else memStamp(b, 'G-C1', fx + g(), y(), 0.8);
      }
      if (vr > 9 && R() < 0.5) memStamp(b, 'G-C2', fx + g() * 1.5, y(), 0.8); // 巨量成交的分钟 → 陨石坑
      if (r1 < -0.25 * k) memStamp(b, 'G-C3', fx + g(), y(), 0.9); // 急跌 → 龙焰焦痕
      if (Math.abs(r15) > 0.6 * k && R() < 0.06) memStamp(b, 'G-F1', fx + g(), y(), 1, r15 > 0 ? 1 : 0); // 一边倒 → 输家的军旗倒在地上
    }
  } finally { Math.random = save; }
  F.memDirty = true;
}
export function drawMemory(b) {
  const F = b.fort; if (!F || !F.tex.ground || !b.R) return;
  const P = b.P, W = Math.ceil(b.W), y0 = b.horizon - 24, H = Math.ceil(b.H - y0), res = Math.min(b.R.resolution, 1.5);
  if (!F.rt || F.rtW !== W || F.rtH !== H || F.rtRes !== res) {
    if (F.rt) F.rt.destroy(true);
    // 精简版 Pixi 没有导出 RenderTexture：从 generateTexture 的返回值拿到这个类
    const RT = F.RTC || (F.RTC = b.R.generateTexture({ target: new P.Container(), frame: new P.Rectangle(0, 0, 1, 1) }).constructor);
    F.rt = RT.create({ width: W, height: H, resolution: res }); F.rtW = W; F.rtH = H; F.rtRes = res; F.memSp.texture = F.rt; F.memDirty = true;
  }
  let list = F.memQ;
  if (F.memDirty) { list = F.mem; F.memDirty = false; b.R.render({ container: new P.Container(), target: F.rt, clear: true }); }
  F.memQ = [];
  if (list.length) {
    const C = F.stampC, T = F.tex.ground, G = F.meta.ground.sets;
    for (let i = 0; i < list.length; i++) {
      const r = list[i], key = G[r.set][r.vi % G[r.set].length], tex = T[key], y = b.horizon + r.v * (b.H - b.horizon), sc = b.scaleAt(y);
      let s = C.children[i]; if (!s) { s = new P.Sprite(tex); s.anchor.set(0.5, 0.6); C.addChild(s); }
      s.texture = tex; s.visible = true; s.alpha = r.a;
      const w = MEM_SIZE[r.set] * r.k * sc * b.us, S = w / tex.frame.width; s.scale.set(S * r.fl, S); s.position.set(r.u * b.W, y - y0);
    }
    for (let i = list.length; i < C.children.length; i++) C.children[i].visible = false;
    b.R.render({ container: C, target: F.rt, clear: false });
    if (C.children.length > 64) C.removeChildren(64).forEach((s) => s.destroy());
  }
  F.memSp.visible = F.mem.length > 0; F.memSp.position.set(0, y0); F.memSp.tint = mix(0xffffff, b.amb || 0xffffff, 0.8); F.memSp.alpha = 0.92;
}

// ---------- 攻城部队（远处行军路上）----------
export function drawSiege(b, dt, toScr, ss) {
  const F = b.fort; if (!F || !F.meta) return;
  const T = F.siegeT || {}, now = b.rt || 0, active = T.side && T.k > 0;
  if (active || F.sg.length) need(b, 'siege');
  const tex = F.tex.siege; if (!tex) return;
  const M = F.meta.siege.units, marchH = 0.22 * 0.24 * ss / 0.44 * 200, amb = mul(b.uamb || 0xffffff, 0xeef0f4);
  // 需要几台：攻势越猛越多（最多 3）；方向不对的、多出来的全部撤回
  const want = active ? Math.min(3, 1 + Math.floor(T.k * 2.99)) : 0;
  const mine = F.sg.filter((s) => s.side === T.side && s.st !== 'back');
  for (const s of F.sg) if (s.st !== 'back' && (s.side !== T.side || mine.indexOf(s) >= want)) { s.st = 'back'; s.t = 0; }
  F.sgCool -= dt;
  if (active && mine.length < want && F.sgCool <= 0) {
    const used = new Set(mine.map((s) => s.slot)), slot = [0, 1, 2].find((i) => !used.has(i)), plan = SIEGE[T.side][slot];
    F.sg.push({ side: T.side, slot, ...plan, x: GATE[T.side], st: 'go', t: 0, ft: 0, at: 0, lane: slot, ph: rand(0, 9) }); F.sgCool = 4;
  }
  for (const s of F.sg) {
    const d = M[s.u], dir = s.side === 'blue' ? 1 : -1, back = s.st === 'back', spd = (s.u === 'beast' ? 15 : 11) * (back ? 1.3 : 1);
    s.t += dt;
    if (s.st === 'go') { s.x += dir * spd * dt; if ((s.x - s.stop) * dir >= 0) { s.x = s.stop; s.st = 'act'; s.at = 0; s.ft = 0; } }
    else if (back) { s.x -= dir * spd * dt; if ((s.x - GATE[s.side]) * dir <= 0) s.done = true; }
    // 动作帧
    let clip = d.clips.march, fi;
    if (s.st === 'act') {
      const A = d.clips[s.act], dur = A.ms.reduce((p, c) => p + c, 0) / 1000;
      s.at += dt;
      const cyc = s.every ? s.at % s.every : Math.min(s.at, dur - 0.001);
      if (cyc < dur) { clip = A; let acc = 0; fi = A.n - 1; for (let i = 0; i < A.n; i++) { acc += A.ms[i] / 1000; if (cyc < acc) { fi = i; break; } } }
      else fi = 0;
      const hitF = s.act === 'raise' ? -1 : 3, prev = s.lastF; s.lastF = clip === A ? fi : -1;
      if (clip === A && fi === hitF && prev !== hitF) siegeHit(b, s, toScr, ss);
    } else {
      s.ft += dt * 1000 * (back ? 1.3 : 1); const per = clip.ms.reduce((p, c) => p + c, 0); fi = ((s.ft % per) / per * clip.n) | 0;
    }
    if (clip === d.clips.march && s.st === 'act') fi = 0;
    const t = tex[`${s.u}-${Object.keys(d.clips).find((c) => d.clips[c] === clip)}-${fi}`]; if (!t) continue;
    const iy = 455 + s.lane * 4, [x, y] = toScr(s.x, iy), S = SIEGE_H[s.u] * marchH / d.hA;
    const native = d.facing === 'right' ? 1 : -1, face = back ? -dir : dir;
    const sp = b.pl.siege.get(t); sp.anchor.set(d.ax / d.cw, d.ay / d.ch); sp.position.set(x, y); sp.scale.set(S * face * native, S);
    sp.alpha = Math.min(1, s.t * 1.2) * (back && Math.abs(s.x - GATE[s.side]) < 30 ? Math.abs(s.x - GATE[s.side]) / 30 : 1); sp.tint = amb;
  }
  F.sg = F.sg.filter((s) => !s.done);
  // 投石车的石弹：抛物线飞向人族城堡，落地起火
  for (const st of F.stones) {
    st.t += dt; const k = Math.min(1, st.t / st.T), ix = lerp(st.x0, st.x1, k), iy = lerp(st.y0, st.y1, k) - st.h * 4 * k * (1 - k);
    const [x, y] = toScr(ix, iy), sp = b.pl.siege.get(tex.stone); sp.anchor.set(0.5); sp.position.set(x, y); sp.scale.set(0.16 * ss / 0.44 * 1.4); sp.rotation = st.t * 7; sp.tint = 0xffffff; sp.alpha = 1;
    const g = b.pl.siegeFx.get(); g.position.set(x, y); g.width = g.height = 16 * ss / 0.44; g.tint = 0xff7a30; g.alpha = 0.8;
    if (k >= 1) { st.done = true; castleHit(b, 'blue', st.x1, st.y1, toScr, ss, 1); }
  }
  F.stones = F.stones.filter((s) => !s.done);
}
function siegeHit(b, s, toScr, ss) {
  const F = b.fort;
  if (s.u === 'catapult') { // 发射石弹
    const p = FIRE_PTS.blue[(Math.random() * 3) | 0];
    F.stones.push({ x0: s.x - 10, y0: 440, x1: p[0] + rand(-20, 20), y1: p[1] + rand(-10, 10), h: 120, t: 0, T: 1.7 });
    return;
  }
  const foe = s.side === 'blue' ? 'red' : 'blue', gx = GATE[foe] + (s.side === 'blue' ? -8 : 8);
  castleHit(b, foe, gx, 425, toScr, ss, 0.6);
}
function castleHit(b, side, ix, iy, toScr, ss, k) { // 城堡被击中：一团火光 + 烟，留下一处会烧一阵的火
  const [x, y] = toScr(ix, iy), z = ss / 0.44;
  b.parts.push({ type: 'glow', spr: 'fire', x, y, vx: 0, vy: 0, life: 0.5, max: 0.5, size: 40 * z * k, add: true, grow: 1 });
  for (let i = 0; i < 6 * k; i++) b.parts.push({ type: 'spark', x, y, vx: rand(-70, 70) * z, vy: -rand(30, 120) * z, life: rand(0.3, 0.6), max: 0.6, col: Math.random() < 0.5 ? '#ffb040' : '#ffe0a0', w: 1.2 });
  b.plumes.push({ x, y, far: false, vx: rand(3, 8), vy: rand(-10, -6), size: 6 * z, life: rand(3, 5), max: 5 });
  if (k >= 1) b.fort.hitFires.push({ side, ix, iy, life: 14, ph: rand(0, 9) });
}

// ---------- 城堡受损（24 小时涨跌）----------
const LV = [0.5, 0.75, 1]; // 受损程度 → 轻伤 / 重创 / 城破
export function setCastle(b, dmg) {
  const F = b.fort; if (!F) return;
  for (const side of ['blue', 'red']) {
    const C = F.cas[side], d = clamp(dmg[side] || 0, 0, 1.5); C.d = d;
    let L = C.lvl; while (L < 3 && d >= LV[L]) L++; while (L > 0 && d < LV[L - 1] - 0.06) L--; // 带迟滞，避免在阈值附近来回跳
    if (L === C.lvl) continue;
    if (L > 0) need(b, 'dmg');
    const first = !F.casInit;
    if (first) { C.from = C.to = C.lvl = L; C.f = 1; continue; } // 开页时直接显示当前状态，不播事件
    if (L === 3 && C.lvl < 3) { C.fallT = b.rt || 0; b.onCastleFall && b.onCastleFall(side); }
    C.from = C.f >= 0.5 ? C.to : C.from; C.to = C.lvl = L; C.f = 0;
  }
  F.casInit = true;
}
// 在 _drawBgImg 里摆好原城堡之后调用：受损图渐变叠加、原图按需淡出；起火点
export function drawCastle(b, piece, x, y, s, tintN, tintD, D, BT, dt, toScr, ss) {
  const F = b.fort; if (!F) return;
  const side = piece === 'castle' ? 'blue' : 'red', C = F.cas[side], bg = b.bgs, n = bg[piece + 'N'], d = bg[piece + 'D'];
  if (C.to || C.from) need(b, 'dmg');
  const DT = F.tex.dmg, have = (lv, v) => lv === 0 || !!(DT && DT[v]);
  C.f = Math.min(1, C.f + dt / 1.8); if (C.f >= 1) C.from = C.to;
  const texOf = (lv, v) => (lv === 0 ? BT[v] && BT[v][piece] : DT && DT[v] && DT[v][piece + lv]);
  let from = C.from, to = C.to, f = C.f;
  if (!have(to, 'day') && !have(to, 'night')) { to = from; f = 1; }
  if (!have(from, 'day') && !have(from, 'night')) from = 0;
  // 底层：from 等级的图（等级 0 = 原图）
  for (const [sp, v] of [[n, 'night'], [d, 'day']]) { if (!sp.visible) continue; const t = texOf(from, v) || BT[v][piece]; if (sp.texture !== t) sp.texture = t; }
  const ovN = F.ov[piece + 'N'], ovD = F.ov[piece + 'D'], blend = to !== from && f < 1;
  const keep = !blend ? 1 : f < 0.5 ? 1 : 2 * (1 - f); // 新图大半显出来后，旧图才淡出（倒塌的塔楼不会凭空消失）
  n.alpha = keep; if (d.visible) d.alpha = (n.visible ? D : 1) * keep;
  for (const [o, base, v] of [[ovN, n, 'night'], [ovD, d, 'day']]) {
    const t = blend && base.visible && texOf(to, v); o.visible = !!t;
    if (!t) continue;
    o.texture = t; o.position.set(x, y); o.scale.set(s, s); o.tint = v === 'night' ? tintN : tintD; o.alpha = f * (v === 'day' && n.visible ? D : 1);
  }
  // 起火点：重创 2 处、城破 4 处；被投石车砸中的地方也会烧一阵
  const lv = f >= 0.5 ? to : from, nf = lv >= 3 ? 4 : lv >= 2 ? 2 : 0, ns = lv >= 3 ? 3 : lv >= 1 ? 1 : 0, t = b.t, z = ss / 0.44;
  const fire = (ix, iy, k, ph) => {
    const [fx, fy] = toScr(ix, iy), fl = 0.75 + 0.15 * Math.sin(t * 9 + ph) + 0.1 * Math.sin(t * 23 + ph * 2), g = b.pl.bgLights.get();
    g.position.set(fx, fy); g.width = g.height = 30 * z * k * fl; g.alpha = 0.85 * fl; g.tint = 0xff6a20;
    if (Math.random() < dt * 0.9 * k && b.plumes.length < 90) b.plumes.push({ x: fx, y: fy - 4 * z, far: false, vx: rand(2, 7), vy: rand(-11, -6), size: 7 * z * k, life: rand(4, 7), max: 7 });
  };
  for (let i = 0; i < Math.max(nf, ns); i++) { const p = FIRE_PTS[side][i]; if (i < nf) fire(p[0], p[1], 1, i * 1.7); else if (Math.random() < dt * 0.7 && b.plumes.length < 90) { const [sx, sy] = toScr(p[0], p[1]); b.plumes.push({ x: sx, y: sy, far: false, vx: rand(2, 6), vy: rand(-10, -6), size: 7 * z, life: rand(4, 7), max: 7 }); } }
  for (const h of F.hitFires) if (h.side === side) { h.life -= dt; fire(h.ix, h.iy, clamp(h.life / 4, 0, 0.8), h.ph); }
  if (piece === 'fort') F.hitFires = F.hitFires.filter((h) => h.life > 0);
}
// 军旗：重创时一半倒下，城破时全部倒下、主塔升起白旗；修复后重新升起
const DROP = { blue: [[], [], [0, 3], [0, 1, 2, 3]], red: [[], [], [2, 3], [0, 1, 2, 3]] };
export function flagState(b, side, i, dt) {
  const F = b.fort; if (!F) return 0;
  const C = F.cas[side], lv = C.f >= 0.5 ? C.to : C.from, down = DROP[side][lv].includes(i);
  const p = F.flagP[side]; p[i] = clamp(p[i] + (down ? dt / 1.4 : -dt / 2), 0, 1);
  if (i === 0) F.white[side] = clamp(F.white[side] + (lv >= 3 && (b.rt || 0) - (C.fallT || 0) > 2 ? dt / 2 : -dt / 1.5), 0, 1);
  return smooth(p[i]);
}
