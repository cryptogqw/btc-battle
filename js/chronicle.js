// 战场编年：当天（本地时间零点起）的分钟 K 线 + 战场事件统计 → 攻城（近 1 小时涨跌）、战场遗留预铺、每日战报
// 分钟线：Binance 1 分钟 K 线（开页时拉取当天 + 前 1 小时）+ 实时成交续上；非 Binance 的币只用开页后的实时成交
// 事件次数（总攻胜利、巨鲸、城墙被击穿 / 撤走、攻城、城破）只统计本机观战期间，存在 localStorage，按币种、日期分开
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const midnight = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const EV = ['wins', 'whales', 'eaten', 'pulled', 'sieges', 'falls'];
const blank = () => { const e = {}; for (const k of EV) e[k] = { blue: 0, red: 0 }; return { ev: e, px: null, from: Date.now(), shown: false }; };
const KEY = (coin, day) => `cw_chr_${coin}_${day}`;
const rd = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export class Chronicle {
  constructor() { this.coin = null; this.bars = []; this.day = dayKey(); this.gen = 0; this.rec = blank(); this.ready = false; }
  // 切换币种：读当天记录，拉分钟线（fetch1m(startMs) → [{t,o,h,l,c,v}]，可为 null）
  async start(coin, fetch1m) {
    const gen = ++this.gen; this.coin = coin; this.bars = []; this.day = dayKey(); this.ready = false;
    this.rec = Object.assign(blank(), rd(KEY(coin, this.day)) || {});
    this._prune();
    if (!fetch1m) { this.ready = true; return null; }
    const from = midnight() - 61 * 60000, bars = [];
    try {
      for (let t = from, i = 0; t < Date.now() && i < 3; i++) {
        const k = await fetch1m(t); if (gen !== this.gen) return null;
        if (!k || !k.length) break;
        for (const x of k) if (!bars.length || x.t > bars[bars.length - 1].t) bars.push(x);
        t = k[k.length - 1].t + 60000; if (k.length < 1000) break;
      }
    } catch (e) { console.warn('分钟 K 线获取失败', e); }
    if (gen !== this.gen) return null;
    // 实时成交可能已经先续上了最新一两分钟：以 K 线为准、实时的接在后面
    const live = this.bars.filter((b) => !bars.length || b.t > bars[bars.length - 1].t);
    this.bars = bars.concat(live); this.ready = true; this._savePx();
    return this.today();
  }
  today() { const m = midnight(); return this.bars.filter((b) => b.t >= m); }
  onTrade(price, usd, ts = Date.now()) {
    const t = Math.floor(ts / 60000) * 60000, B = this.bars, b = B[B.length - 1];
    if (b && b.t === t) { b.c = price; if (price > b.h) b.h = price; if (price < b.l) b.l = price; b.v += usd; }
    else if (!b || t > b.t) { B.push({ t, o: price, h: price, l: price, c: price, v: usd }); if (B.length > 1600) B.splice(0, B.length - 1600); }
  }
  // 近 N 分钟涨跌（%）；分钟线不够时返回 null
  ch(min) {
    const B = this.bars; if (B.length < 2) return null;
    const last = B[B.length - 1], t0 = last.t - min * 60000;
    let ref = null; for (let i = B.length - 1; i >= 0; i--) if (B[i].t <= t0) { ref = B[i]; break; }
    if (!ref) { if (last.t - B[0].t < min * 0.33 * 60000) return null; ref = B[0]; }
    return (last.c / ref.c - 1) * 100;
  }
  add(type, side) { if (!this.coin || this.off) return; this.rec.ev[type][side]++; this._save(); }
  // 每次刷新调用：过了零点 → 返回昨天的日期（调用方弹出战报、清场）
  tick() {
    const d = dayKey(); if (d === this.day || !this.coin) return null;
    const prev = this.day; this._savePx(); wr(KEY(this.coin, prev), this.rec);
    this.day = d; this.rec = blank(); this._save();
    return prev;
  }
  // 某一天的战报数据（价格统计来自分钟线，没有就用存下来的摘要）
  report(day = this.day) {
    const rec = day === this.day ? this.rec : rd(KEY(this.coin, day)); if (!rec) return null;
    if (day === this.day) this._savePx();
    return { day, coin: this.coin, ...rec };
  }
  markShown(day) { const r = rd(KEY(this.coin, day)); if (r) { r.shown = true; wr(KEY(this.coin, day), r); } }
  yesterday() { const d = dayKey(midnight() - 3600e3), r = rd(KEY(this.coin, d)); return r && !r.shown && r.px ? d : null; }
  _savePx() {
    const m = midnight(new Date(this.day + 'T12:00:00').getTime()), B = this.bars.filter((b) => b.t >= m && b.t < m + 864e5); if (!B.length) return;
    let hi = -Infinity, lo = Infinity, pk = B[0].o, tr = B[0].o, dd = 0, ru = 0;
    for (const b of B) { hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); pk = Math.max(pk, b.h); tr = Math.min(tr, b.l); dd = Math.min(dd, (b.l / pk - 1) * 100); ru = Math.max(ru, (b.h / tr - 1) * 100); }
    this.rec.px = { open: B[0].o, close: B[B.length - 1].c, hi, lo, dd, ru, from: B[0].t, to: B[B.length - 1].t + 60000 };
  }
  _save() { clearTimeout(this._st); this._st = setTimeout(() => { this._savePx(); wr(KEY(this.coin, this.day), this.rec); }, 1500); }
  _prune() { // 只留最近 8 天
    try { const old = midnight() - 8 * 864e5; for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('cw_chr_')) { const d = k.slice(-10); if (new Date(d + 'T00:00:00').getTime() < old) localStorage.removeItem(k); } } } catch {}
  }
}

// 战报卡片（羊皮纸卷轴 + 胜方徽章）
export function renderReport(el, r, T, fmtPx) {
  if (!r) return;
  const px = r.px, e = r.ev, up = px ? px.close >= px.open : true, pct = (v) => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
  const vs = (k) => `<b class="c-blue">${T('repHum')} ${e[k].blue}</b> · <b class="c-red">${T('repOrc')} ${e[k].red}</b>`;
  const hm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const rows = [];
  if (px) {
    rows.push([T('repChg'), `<b class="${up ? 'c-blue' : 'c-red'}">${pct((px.close / px.open - 1) * 100)}</b> <small>${fmtPx(px.open)} → ${fmtPx(px.close)}</small>`]);
    rows.push([T('repHL'), `${fmtPx(px.hi)} / ${fmtPx(px.lo)}`]);
    rows.push([T('repDD'), `<b class="c-red">${pct(px.dd)}</b> · ${T('repRU')} <b class="c-blue">${pct(px.ru)}</b>`]);
  }
  rows.push([T('repWins'), vs('wins')], [T('repWhales'), vs('whales')]);
  rows.push([T('repWalls'), T('repWallsV', e.eaten.blue + e.eaten.red, e.pulled.blue + e.pulled.red)]);
  rows.push([T('repSiege'), vs('sieges')]);
  if (e.falls.blue + e.falls.red) rows.push([T('repFalls'), T('repFallsV', e.falls.blue, e.falls.red)]);
  el.innerHTML = `<div class="rep-scroll"><button type="button" class="rep-x" aria-label="${T('repClose')}">✕</button>
    <img class="rep-seal" src="./assets/fort/${up ? 'r2' : 'r3'}.webp?v=1" alt="">
    <h3>${T('repTitle', r.day, String(r.coin || '').toUpperCase())}</h3>
    <div class="rep-win ${up ? 'c-blue' : 'c-red'}">${px ? T(up ? 'repWinB' : 'repWinR') : ''}</div>
    <table>${rows.map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`).join('')}</table>
    <p class="rep-note">${T('repNote', hm(r.from))}</p></div>`;
  el.hidden = false; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  el.querySelector('.rep-x').onclick = () => { el.classList.remove('show'); setTimeout(() => (el.hidden = true), 300); };
}
