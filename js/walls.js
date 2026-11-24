// 盘口城墙：从实时盘口里找出「挂单墙」——某个价位附近堆积、明显高出周围的大额挂单
// 买单墙（当前价下方）= 人族城墙，卖单墙（上方）= 兽族城墙；墙离当前价越近，在战场上越靠近前线。
// 判定只看真实数据：
//   被吃掉 —— 主动成交真的打在这道墙的价位上，并把它成交掉大半 → 城墙倒塌
//   撤墙   —— 墙消失了，但打在它价位上的成交很少（挂单者自己撤了）→ 城墙化作虚影消失
const RANGE = 0.01, KEEP = 0.012, SHOW = 2; // 只看 ±1% 内；超出 1.2% 不再跟踪；每边最多显示 2 道墙
const PEND_MS = 3000; // 墙要稳定存在 3 秒才立起来（盘口跳动很快，避免闪现）
const nice = (x) => { const e = 10 ** Math.floor(Math.log10(x)), m = x / e; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e; };

export class WallTracker {
  constructor() { this.reset(); }
  reset() { this.step = 0; this.map = new Map(); this.events = []; this.dbg = null; }
  // 逐笔主动成交：主动卖单打在买单墙的价位上 → 买单墙被吃；主动买单打在卖单墙上 → 卖单墙被吃
  onTrade(price, usd, side) {
    for (const w of this.map.values()) {
      if (w.st === 'gone' || (w.side === 'bid') !== (side === 'sell')) continue;
      if (price >= w.lo - this.step * 0.25 && price <= w.hi + this.step * 0.25) { w.filled += usd; w.touchT = Date.now(); }
    }
  }
  // th：当前币的大单门槛（markets.js thresholdsFor）；返回给战场的城墙列表
  update(book, mid, bb, ba, th, k = 1) {
    const now = Date.now();
    if (!this.step) this.step = nice(mid * 0.0004); // 价位分桶：约 0.04%（BTC 约 $50）
    const step = this.step, agg = { bid: new Map(), ask: new Map() };
    for (const [side, m] of [['bid', book.bids], ['ask', book.asks]]) {
      const A = agg[side];
      for (const [p, q] of m) {
        const d = side === 'bid' ? (mid - p) / mid : (p - mid) / mid; if (d < 0 || d > KEEP) continue;
        const k = Math.floor(p / step), u = p * q, o = A.get(k);
        if (o) { o.u += u; o.pu += p * u; } else A.set(k, { u, pu: p * u });
      }
    }
    // 墙 = 比附近价位（两侧各 6 桶，不含紧挨着的）的中位数高出 4 倍以上、且金额够大的桶
    // （贴着现价的几档本来就很厚，是做市商的常规挂单，和周围比并不突出，不算墙）
    const dMin = 0.0012 * k; // 贴着现价 0.12% 以内是做市商的常规挂单，随价格不停改价，不当作墙（立起来以后的墙会一直跟踪到被吃 / 被撤）
    const minUsd = th.heavy, T2 = minUsd * 2.4, T3 = minUsd * 6; this.dbg = { step, minUsd };
    for (const side of ['bid', 'ask']) {
      const A = agg[side], u = (k) => { const o = A.get(k); return o ? o.u : 0; };
      const isWall = (k, o) => {
        if (o.u < minUsd) return false;
        const nb = []; for (let j = 2; j <= 7; j++) nb.push(u(k - j), u(k + j));
        nb.sort((a, b) => a - b); return o.u >= 4 * (nb[nb.length >> 1] + 1);
      };
      const cand = [...A].filter(([kk, o]) => { const d = side === 'bid' ? (mid - o.pu / o.u) / mid : (o.pu / o.u - mid) / mid; return d >= dMin && d <= RANGE && isWall(kk, o); })
        .sort((a, b) => b[1].u - a[1].u).slice(0, 4);
      for (const [k] of cand) {
        const id = side + k;
        if (!this.map.has(id)) this.map.set(id, { id, side, k, lo: k * step, hi: (k + 1) * step, peak: 0, cur: 0, filled: 0, born: now, st: 'pend', touchT: 0 });
        this.map.get(id).cand = now;
      }
    }
    const out = [], ev = [];
    for (const w of this.map.values()) {
      const o = agg[w.side].get(w.k); w.cur = o ? o.u : 0; if (o) w.px = o.pu / o.u;
      const px = w.px || (w.lo + w.hi) / 2, d = w.side === 'bid' ? (mid - px) / mid : (px - mid) / mid;
      if (w.st === 'pend') {
        if (now - w.cand > 1200) { this.map.delete(w.id); continue; } // 没稳定住，丢掉
        if (now - w.born >= PEND_MS) { w.st = 'up'; w.peak = w.cur; w.filled = 0; } else continue;
      }
      if (d > KEEP || d < -0.002 && !w.filled) { this.map.delete(w.id); continue; } // 价格离得太远 / 跳空越过：不再跟踪
      w.peak = Math.max(w.peak, w.cur);
      const crossed = w.side === 'bid' ? ba < w.lo : bb > w.hi; // 价格已经整个穿过这个价位
      const fill = w.filled / Math.max(w.peak, 1);
      let end = null;
      if (w.cur < 0.35 * w.peak || crossed) end = fill >= 0.4 || (crossed && fill >= 0.2) ? 'eaten' : 'pulled';
      if (end) { ev.push({ type: end, side: w.side === 'bid' ? 'blue' : 'red', usd: w.peak, filled: w.filled, id: w.id }); w.st = end; this.map.delete(w.id); }
      const tier = w.peak >= T3 ? 3 : w.peak >= T2 ? 2 : 1;
      out.push({ id: w.id, side: w.side === 'bid' ? 'blue' : 'red', d: Math.max(0, d), tier, dmg: Math.min(1, fill), usd: w.peak, px, st: w.st, hot: now - w.touchT < 1500 });
    }
    // 每边只显示最大的两道（已结束的照常交给战场播放倒塌 / 消失动画）
    const res = [];
    for (const side of ['blue', 'red']) {
      const up = out.filter((w) => w.side === side && w.st === 'up').sort((a, b) => b.usd - a.usd).slice(0, SHOW);
      res.push(...up, ...out.filter((w) => w.side === side && w.st !== 'up'));
    }
    this.events.push(...ev);
    return res;
  }
  take() { const e = this.events; this.events = []; return e; }
}
