// 组件组合图鉴（gallery.html）：用同一套生成器随机拼一批飞机、Boss 和几段地形，直观看组合出来的变化
import { buildAircraft, buildBoss, turretTex, hash32, loadKit, setKit, kitCanvas, kitPart, loadKit2, loadKit3 } from './airkit.js?v=20b9a9c4';
import { loadGround4 } from './ground4.js?v=20b9a9c4';
import { Terrain, SEGS } from './terrain.js?v=20b9a9c4';
const $ = (id) => document.getElementById(id);
function show(art, scale, withTurrets) {
  const c = document.createElement('canvas'); c.width = Math.ceil(art.w * scale); c.height = Math.ceil(art.h * scale);
  const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(Math.PI); x.scale(scale, scale); x.translate(-art.w / 2, -art.h / 2); // 机头朝下，和游戏里一样
  x.imageSmoothingQuality = 'high'; x.drawImage(art.c, 0, 0);
  if (withTurrets) for (const t of art.turrets) {
    x.save(); x.translate(t.x, t.y);
    if (t.img) { const c2 = kitCanvas(t.img, art.pal), pv = kitPart(t.img).anchors.pivot; x.scale(t.s, t.s); x.drawImage(c2, -pv[0], -pv[1]); } // 手绘炮塔绕 pivot
    else { const T = turretTex(t.type, art.pal, t.r); x.drawImage(T.c, -T.ax * T.c.width, -T.ay * T.c.height); }
    x.restore();
  }
  const d = document.createElement('div'); d.className = 'cell'; d.appendChild(c); const s = document.createElement('small'); s.textContent = art.parts.join(' · '); d.appendChild(s); return d;
}
function run(seed) {
  $('seed').textContent = seed;
  for (const id of ['small', 'mid', 'heavy', 'boss', 'strips']) $(id).innerHTML = '';
  const z = (a, k) => k / (a.res || 1); // 手绘按 2 倍分辨率烘焙，显示时缩回同样大小
  for (let i = 0; i < 40; i++) { const a = buildAircraft('small', hash32(seed + 's' + i)); $('small').appendChild(show(a, z(a, 0.9), true)); }
  for (let i = 0; i < 14; i++) { const a = buildAircraft('mid', hash32(seed + 'm' + i)); $('mid').appendChild(show(a, z(a, 0.75), true)); }
  for (let i = 0; i < 8; i++) { const a = buildAircraft('heavy', hash32(seed + 'h' + i)); $('heavy').appendChild(show(a, z(a, 0.6), true)); }
  for (let i = 0; i < 6; i++) { const a = buildBoss(hash32(seed + 'b' + i)); $('boss').appendChild(show(a, a.kit ? Math.min(0.8, 600 / a.w) : 0.55, true)); }
  // 地形：3 条，每条 14 块
  for (let k = 0; k < 3; k++) {
    const T = new Terrain(hash32(seed + 't' + k), 400, 0.8, 1), N = 14, cv = document.createElement('canvas'); cv.width = 400; cv.height = T.CH * N;
    const x = cv.getContext('2d'), labs = [];
    for (let i = 0; i < N; i++) {
      const ch = T.chunk(i), top = (N - 1 - i) * T.CH; x.drawImage(ch.canvas, 0, top, 400, T.CH);
      for (const s of ch.spawns) { x.fillStyle = '#ff3030'; x.beginPath(); x.arc(s.x, top + s.y, 4, 0, 7); x.fill(); }
      for (const e of ch.emit) { x.fillStyle = '#ffd040'; x.beginPath(); x.arc(e.x, top + e.y, 3, 0, 7); x.fill(); }
      const sg = T.seg(i * T.CH + T.CH / 2); if (!labs.length || labs[labs.length - 1].i !== sg.i) labs.push({ i: sg.i, name: SEGS[sg.type].name, y: top + T.CH - 20 });
    }
    const wrap = document.createElement('div'); wrap.className = 'strip'; wrap.appendChild(cv);
    for (const l of labs) { const s = document.createElement('span'); s.className = 'lab'; s.textContent = l.name; s.style.top = (l.y / cv.height * 100) + '%'; wrap.appendChild(s); }
    $('strips').appendChild(wrap);
  }
}
let seed = Number(new URLSearchParams(location.search).get('seed')) || (Date.now() % 1e6);
$('again').onclick = () => { seed = (seed * 7919 + 13) % 1e6; history.replaceState(null, '', '?seed=' + seed); run(seed); };
let kit = null;
const useKit = $('kit');
useKit.onchange = () => { setKit(useKit.checked ? kit : null); run(seed); };
loadKit().then((k) => { kit = k; useKit.disabled = false; useKit.checked = true; setKit(k); run(seed); }, (e) => { console.warn('手绘部件加载失败，使用程序占位', e); run(seed); });

// KIT/02：直接展示手绘图（旗舰姿态、战舰、护盾带 / 激光拼接、弹药、爆炸序列动画、烟、碎片、云）
loadKit2().then((K) => {
  const box = $('k2'), anim = [];
  const card = (label, w, h, draw, dark) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), c); const d = document.createElement('div'); d.className = 'cell' + (dark ? ' dark' : ''); d.appendChild(c); const s = document.createElement('small'); s.textContent = label; d.appendChild(s); box.appendChild(d); return c; };
  const img = (id) => K.img[id], P = (id) => K.parts[id];
  const fit = (id, mw, mh, marks) => { const [w, h] = P(id).size, k = Math.min(mw / w, mh / h, 1); card(id + ' ' + P(id).name, Math.round(w * k), Math.round(h * k), (x) => { if (P(id).blend === 'add') x.globalCompositeOperation = 'lighter'; x.drawImage(img(id), 0, 0, w * k, h * k); x.globalCompositeOperation = 'source-over'; if (marks) for (const key of marks) for (const pt of [].concat(P(id).anchors[key] && typeof P(id).anchors[key][0] === 'number' ? [P(id).anchors[key]] : P(id).anchors[key] || [])) { x.fillStyle = '#ff3040'; x.beginPath(); x.arc(pt[0] * k, pt[1] * k, 3, 0, 7); x.fill(); } }, P(id).blend === 'add'); };
  for (const id of ['P1', 'P1-L', 'P1-R', 'P1-D']) fit(id, 220, 200, ['guns', 'pylons', 'exhaust']);
  fit('P2', 110, 110, ['guns', 'exhaust']);
  card('B1 护盾带 ×3 拼接', 600, 76, (x) => { x.globalCompositeOperation = 'lighter'; for (let i = 0; i < 3; i++) x.drawImage(img('B1'), i * 200, 6, 200, 25); x.drawImage(img('B2'), -10, 0, 40, 40); x.drawImage(img('B2'), 570, 0, 40, 40); }, true);
  card('W4 激光 ×2 拼接', 64, 256, (x) => { x.globalCompositeOperation = 'lighter'; for (let i = 0; i < 2; i++) x.drawImage(img('W4'), 0, i * 128, 32, 128); x.drawImage(img('W4-S'), 0, 200, 64, 64); }, true);
  card('弹药 W1 W2 W3 W6 ×4 X5 ×2', 360, 120, (x) => { const L = [['W1', 10, 0.6], ['W2', 40, 0.8], ['W3', 100, 0.6], ['W6', 150, 1], ['W6-D', 200, 1], ['W6-L', 250, 0.7], ['W6-LD', 310, 0.7]]; for (const [id, px, k] of L) { const [w, h] = P(id).size; x.globalCompositeOperation = P(id).blend === 'add' ? 'lighter' : 'source-over'; x.drawImage(img(id), px, 60 - h * k / 2, w * k, h * k); } }, true);
  for (const id of ['W5', 'W7']) fit(id, 200, 200);
  for (const [id, fps, sz] of [['X1', 15, 160], ['X2', 12, 220]]) { const c = card(id + ' 序列 ' + K.frames[id].length + ' 帧 @' + fps + 'fps', sz, sz, () => {}); anim.push({ c, F: K.frames[id], fps }); }
  for (const id of ['X4', 'X4-2', 'X4-3']) fit(id, 110, 110);
  card('X3 碎片 ×8', 320, 40, (x) => K.frames.X3.forEach((f, i) => x.drawImage(f, i * 40, 0, 40, 40)));
  for (const id of ['G4', 'G4-2', 'G4-3']) fit(id, 240, 135);
  const t0 = performance.now();
  (function tick(now) { for (const A of anim) { const x = A.c.getContext('2d'), f = Math.floor(Math.max(0, now - t0) / 1000 * A.fps) % (A.F.length + 6); x.clearRect(0, 0, A.c.width, A.c.height); if (f < A.F.length) x.drawImage(A.F[f], 0, 0, A.c.width, A.c.height); } requestAnimationFrame(tick); })(t0);
}, (e) => { $('k2').textContent = 'KIT/02 加载失败：' + e.message; });

// KIT/03：母舰四档战损（标出炮位 / 机库 / 伤损区）、舰载机、侧风分层、弹体、光束、命中和爆炸序列
loadKit3().then(async (K) => {
  const box = $('k3'), anim = [], D = K.data;
  await Promise.all(['iron', 'ivory', 'scythe', 'whale'].map((t) => K.ship(t)));
  const card = (label, w, h, draw, dark) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), c); const d = document.createElement('div'); d.className = 'cell' + (dark ? ' dark' : ''); d.appendChild(c); const s = document.createElement('small'); s.textContent = label; d.appendChild(s); box.appendChild(d); return c; };
  const dot = (x, px, py, col) => { x.fillStyle = col; x.beginPath(); x.arc(px, py, 3, 0, 7); x.fill(); };
  for (const t of ['iron', 'ivory', 'scythe', 'whale']) { const U = D.units[t]; U.frames.forEach((f, i) => { const im = K.img[f], w = 260, h = Math.round(w * im.naturalHeight / im.naturalWidth); card(U.name + ' · ' + U.damage.stages[i], w, h, (x) => { x.drawImage(im, 0, 0, w, h); if (i === 0) { for (const g of U.guns) dot(x, g[0] * w, g[1] * h, '#ff3040'); for (const g of U.hangars) dot(x, g[0] * w, g[1] * h, '#f6c945'); for (const g of U.zones) dot(x, g[0] * w, g[1] * h, '#ffffff'); } }); }); }
  for (const t of ['iron', 'ivory', 'scythe', 'whale']) for (const e of D.units[t].escorts) card(D.units[e].name, 90, 94, (x) => x.drawImage(K.img[e], 0, 0, 90, 94));
  for (const id of ['sidewind', 'sidewind-left', 'sidewind-core', 'sidewind-right']) card(id === 'sidewind' ? '侧风' : id.replace('sidewind-', '侧风 · '), 130, 107, (x) => x.drawImage(K.img[id], 0, 0, 130, 107));
  card('弹体 ×13', 520, 60, (x) => ['needle', 'boomerang', 'missile', 'shell', 'pellets', 'cube', 'star', 'diamond', 'sickle', 'halo', 'torpedo', 'mine', 'fork'].forEach((id, i) => x.drawImage(K.img[id], i * 40, 10, 40, id === 'missile' ? 40 : 40)), true);
  card('光束 beam / heatbeam', 80, 200, (x) => { x.globalCompositeOperation = 'lighter'; x.drawImage(K.img.beam, 0, 0, 40, 200); x.drawImage(K.img.heatbeam, 40, 0, 40, 200); }, true);
  for (const id of ['impact', 'ionhit', 'voidhit', 'blast']) { const s = D.sprites[id], c = card(id + ' 序列 ' + s.frames + ' 帧 @' + s.fps + 'fps', 140, 140, () => {}, true); anim.push({ c, F: K.frames[id], fps: s.fps }); }
  card('碎片 ×8', 320, 40, (x) => K.frames.debris.forEach((f, i) => x.drawImage(f, i * 40, 0, 40, 40)), true);
  card('smoke / muzzle / launch', 210, 70, (x) => { x.drawImage(K.img.smoke, 0, 0, 70, 70); x.globalCompositeOperation = 'lighter'; x.drawImage(K.img.muzzle, 70, 0, 70, 70); x.drawImage(K.img.launch, 140, 0, 70, 70); }, true);
  const t0 = performance.now();
  (function tick(now) { for (const A of anim) { const x = A.c.getContext('2d'), f = Math.floor(Math.max(0, now - t0) / 1000 * A.fps) % (A.F.length + 6); x.clearRect(0, 0, A.c.width, A.c.height); if (f < A.F.length) x.drawImage(A.F[f], 0, 0, A.c.width, A.c.height); } requestAnimationFrame(tick); })(t0);
}, (e) => { $('k3').textContent = 'KIT/03 加载失败：' + e.message; });

loadGround4().then(async (K) => { await K.all; // KIT/04 地表（图鉴等全部素材到齐再画）
  const box = $('k4'), D = K.data, anim = [];
  const card = (label, w, h, draw, dark) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.imageSmoothingEnabled = false; draw(x, c); const d = document.createElement('div'); d.className = 'cell' + (dark ? ' dark' : ''); d.append(c); const l = document.createElement('small'); l.textContent = label; d.append(l); box.append(d); return c; };
  D.sectors.forEach((s, i) => card((i + 1) + ' · ' + s.name + '（' + s.id + '）', 120, 470, (x) => { x.drawImage(K.img[s.map], 0, 0, 120, 360); x.drawImage(K.img[s.mask], 0, 365, 120, 105); }));
  const row = (label, ids, w, h) => card(label, ids.length * w, h, (x) => ids.forEach((id, i) => { const im = K.img[id], k = Math.min(w / im.naturalWidth, h / im.naturalHeight); x.drawImage(im, i * w + (w - im.naturalWidth * k) / 2, (h - im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k); }));
  row('₿ 雕像 ×4（沙丘 / 苔藓 / 海潮 / 冰封）', ['relic-dune', 'relic-moss', 'relic-tide', 'relic-ice'], 120, 90);
  row('坠毁母舰残骸 ×4（铁幕 / 白象牙 / 夜镰 / 巨鲸）', ['wreck-iron', 'wreck-ivory', 'wreck-scythe', 'wreck-whale'], 150, 80);
  row('翻滚坠落残片 ×6', D.fallSprites, 70, 56);
  row('撞痕 / 投影 / 泡沫 / 地面碎屑 ×4', ['gouge', 'shadow', 'foam', 'cover-sand', 'cover-green', 'cover-rubber', 'cover-snow'], 90, 50);
  for (const id of ['splash', 'dust']) anim.push({ c: card(id === 'splash' ? '落海水花 4 帧' : '触地尘爆 4 帧', 110, 110, () => {}, true), F: K.frames[id] });
  const t0 = performance.now();
  (function tick(now) { for (const A of anim) { const x = A.c.getContext('2d'), f = Math.floor(Math.max(0, now - t0) / 1000 * 6) % (A.F.length + 3); x.imageSmoothingEnabled = false; x.clearRect(0, 0, 110, 110); if (f < A.F.length) x.drawImage(A.F[f], 0, 0, 110, 110); } requestAnimationFrame(tick); })(t0);
}, (e) => { $('k4').textContent = 'KIT/04 加载失败：' + e.message; });
