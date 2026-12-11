// 组件组合图鉴（gallery.html）：用同一套生成器随机拼一批飞机、Boss 和几段地形，直观看组合出来的变化
import { buildAircraft, buildBoss, turretTex, hash32 } from './airkit.js?v=69eb6b81';
import { Terrain, SEGS } from './terrain.js?v=69eb6b81';
const $ = (id) => document.getElementById(id);
function show(art, scale, withTurrets) {
  const c = document.createElement('canvas'); c.width = Math.ceil(art.w * scale); c.height = Math.ceil(art.h * scale);
  const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(Math.PI); x.scale(scale, scale); x.translate(-art.w / 2, -art.h / 2); // 机头朝下，和游戏里一样
  x.drawImage(art.c, 0, 0);
  if (withTurrets) for (const t of art.turrets) { const T = turretTex(t.type, art.pal, t.r); x.save(); x.translate(t.x, t.y); x.drawImage(T.c, -T.ax * T.c.width, -T.ay * T.c.height); x.restore(); }
  const d = document.createElement('div'); d.className = 'cell'; d.appendChild(c); const s = document.createElement('small'); s.textContent = art.parts.join(' · '); d.appendChild(s); return d;
}
function run(seed) {
  $('seed').textContent = seed;
  for (const id of ['small', 'mid', 'heavy', 'boss', 'strips']) $(id).innerHTML = '';
  for (let i = 0; i < 40; i++) $('small').appendChild(show(buildAircraft('small', hash32(seed + 's' + i)), 0.9, true));
  for (let i = 0; i < 14; i++) $('mid').appendChild(show(buildAircraft('mid', hash32(seed + 'm' + i)), 0.75, true));
  for (let i = 0; i < 8; i++) $('heavy').appendChild(show(buildAircraft('heavy', hash32(seed + 'h' + i)), 0.6, true));
  for (let i = 0; i < 6; i++) $('boss').appendChild(show(buildBoss(hash32(seed + 'b' + i)), 0.55, true));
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
run(seed);
