// 空战版声音：配乐 = MIDI 乐谱（assets/audio/midi）由这里的 FM / 芯片音色合成器实时演奏；音效 = AAC 采样（assets/audio/sfx）
// - 配乐按 marker 切段、随机排段，按强度开关音轨，速度随活跃度变化，蓝 / 红主旋律随多空切换，地貌 / 昼夜换主题，Boss 有专属主题
// - 插曲（Stinger）在下一小节线插入；价格每跳一下按当前和弦弹一个音
// - 音效：同类随机变体、不连续重复、随机音高、按画面 x 放声像、限流；持续音（引擎、护盾、战舰、环境底噪）按战场状态实时调音量
import { AudioController } from './music.js?v=9f056b2b';

const BASE = 'assets/audio/';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mtof = (k) => 440 * Math.pow(2, (k - 69) / 12);
const pick = (a) => a[(Math.random() * a.length) | 0];

// ---------- MIDI 文件解析（Standard MIDI File，只取音符、速度、marker、音轨名） ----------
export function parseMidi(buf) {
  const b = new Uint8Array(buf), dv = new DataView(buf);
  const str = (i, n) => String.fromCharCode(...b.subarray(i, i + n));
  if (str(0, 4) !== 'MThd') throw new Error('不是 MIDI 文件');
  const ntr = dv.getUint16(10), ppq = dv.getUint16(12), tracks = []; let i = 14, tempo = 500000;
  const vlq = () => { let v = 0, c; do { c = b[i++]; v = (v << 7) | (c & 127); } while (c & 128); return v; };
  for (let t = 0; t < ntr; t++) {
    if (str(i, 4) !== 'MTrk') throw new Error('MIDI 音轨损坏'); const len = dv.getUint32(i + 4); i += 8; const end = i + len;
    let tick = 0, rs = 0, name = '', ch = 0; const notes = [], open = new Map(), markers = [];
    while (i < end) {
      tick += vlq(); let s = b[i];
      if (s === 0xff) { const ty = b[i + 1]; i += 2; const l = vlq(), data = b.subarray(i, i + l); i += l;
        if (ty === 3) name = String.fromCharCode(...data); else if (ty === 6) markers.push({ tick, text: String.fromCharCode(...data) }); else if (ty === 0x51 && tick === 0) tempo = (data[0] << 16) | (data[1] << 8) | data[2];
        continue; }
      if (s === 0xf0 || s === 0xf7) { i++; i += vlq(); continue; }
      if (s & 0x80) { rs = s; i++; } else s = rs;
      const ty = s >> 4, d1 = b[i], d2 = ty === 0xc || ty === 0xd ? 0 : b[i + 1]; i += ty === 0xc || ty === 0xd ? 1 : 2; ch = s & 15;
      if (ty === 9 && d2 > 0) { const k = ch * 128 + d1; if (!open.has(k)) open.set(k, []); const n = { t: tick, k: d1, v: d2, d: 0, ch }; open.get(k).push(n); notes.push(n); }
      else if (ty === 8 || (ty === 9 && d2 === 0)) { const q = open.get(ch * 128 + d1); const n = q && q.shift(); if (n) n.d = tick - n.t; }
    }
    for (const n of notes) if (!n.d) n.d = ppq / 4;
    tracks.push({ name, notes, markers }); i = end;
  }
  return { ppq, bpm: Math.round(60e6 / tempo), tracks };
}

// 把乐谱按小节分桶：bars[i] = [{ tr, k, v, t（小节内的拍数）, d（拍数） }]
function bucket(m, meta) {
  const bt = m.ppq * 4, bars = Array.from({ length: meta.bars }, () => []);
  for (const tr of m.tracks) if (tr.name && tr.name !== 'conductor') for (const n of tr.notes) { const bi = Math.floor(n.t / bt); if (bars[bi]) bars[bi].push({ tr: tr.name, k: n.k, v: n.v / 127, t: (n.t - bi * bt) / m.ppq, d: n.d / m.ppq }); }
  // 段落：marker（从 1 起算的小节号）→ [起始小节下标, 小节数]
  const mk = Object.entries(meta.markers).sort((a, b) => a[1] - b[1]), sec = {};
  mk.forEach(([k, s], j) => { const e = j + 1 < mk.length ? mk[j + 1][1] : meta.bars + 1; sec[k] = [s - 1, e - s]; });
  return { ...meta, bars, sec };
}

// ---------- 和弦（价格音符取音） ----------
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function chordTones(name) {
  const m = /^([A-G])([b#]?)(m?)(7?)/.exec(name || 'Dm'); if (!m) return [2, 5, 9];
  const r = NOTE[m[1]] + (m[2] === 'b' ? -1 : m[2] === '#' ? 1 : 0), iv = m[3] ? [0, 3, 7] : [0, 4, 7]; if (m[4]) iv.push(10);
  return iv.map((x) => (r + x + 12) % 12);
}

// ---------- 合成器 ----------
class Synth {
  constructor(ctx, out, verb) {
    this.ctx = ctx; this.out = out; this.verb = verb; this.busy = []; // 正在发声的结束时刻（限制同时发声数）
    const n = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = n;
    this.pan = {}; for (const [k, v] of Object.entries({ pad: 0, bass: 0, lead: 0.08, arp: -0.35, power: 0.18, counter: 0.4, drums: 0, hat: 0.25 })) { const p = ctx.createStereoPanner(); p.pan.value = v; p.connect(out); this.pan[k] = p; }
    this.send = {}; for (const k of ['pad', 'lead', 'arp', 'power', 'counter']) { const g = ctx.createGain(); g.gain.value = { pad: 0.35, lead: 0.25, arp: 0.3, power: 0.25, counter: 0.45 }[k]; g.connect(verb); this.send[k] = g; }
  }
  _room(t, max) { this.busy = this.busy.filter((e) => e > t); if (this.busy.length >= max) return false; return true; }
  _env(g, t, a, peak, dec, sus, rel, end) { const p = g.gain; p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(peak, t + a); p.setTargetAtTime(peak * sus, t + a, dec); p.setTargetAtTime(0.0001, Math.max(end, t + a), rel); }
  _osc(type, f, t, end) { const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.start(t); o.stop(end); return o; }
  _route(node, bus) { node.connect(this.pan[bus]); if (this.send[bus]) node.connect(this.send[bus]); }
  // FM 两算子：mod → carrier.frequency；idx = 调制指数（随时间从 i0 衰减到 i1）
  _fm(t, f, dur, vel, P, bus) {
    const c = this.ctx, end = t + dur + P.rel * 5, g = c.createGain();
    for (const det of P.det || [0]) {
      const car = this._osc(P.cw || 'sine', f * (P.cr || 1) * Math.pow(2, det / 1200), t, end), mod = this._osc('sine', f * P.mr, t, end), mg = c.createGain(), fm = f * P.mr;
      mg.gain.setValueAtTime(fm * P.i0, t); if (P.iA) { mg.gain.setValueAtTime(fm * 0.01, t); mg.gain.linearRampToValueAtTime(fm * P.i0, t + P.iA); } mg.gain.setTargetAtTime(fm * P.i1, t + (P.iA || 0), P.it);
      mod.connect(mg).connect(car.frequency); car.connect(g);
    }
    this._env(g, t, P.a, vel * P.vol / (P.det ? P.det.length : 1), P.d, P.s, P.rel, t + dur);
    if (P.lp) { const f2 = c.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = P.lp; g.connect(f2); this._route(f2, bus); } else this._route(g, bus);
    this.busy.push(end);
  }
  note(tr, t, k, vel, dur, night) {
    if (!this._room(t, tr === 'drums' || tr === 'drums-hi' ? 40 : 26)) return;
    if (tr === 'drums' || tr === 'drums-hi') return this.drum(t, k, vel * (tr === 'drums-hi' ? 0.8 : 1));
    const f = mtof(k), c = this.ctx;
    if (tr === 'bass') return this._fm(t, f, dur * 0.92, vel, { mr: 1, i0: 3.2, i1: 0.9, it: 0.06, a: 0.004, d: 0.18, s: 0.55, rel: 0.04, vol: 0.34, lp: 2200 }, 'bass');
    if (tr === 'pad') { // 柔和的合成铺底：两个失谐三角波 + 一点锯齿，低通
      const end = t + dur + 0.6, g = c.createGain(), lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = night ? 900 : 1500; lp.Q.value = 0.4;
      for (const [ty, det, a] of [['triangle', -7, 1], ['triangle', 7, 1], ['sawtooth', 0, 0.25]]) { const o = this._osc(ty, f * Math.pow(2, det / 1200), t, end), og = c.createGain(); og.gain.value = a; o.connect(og).connect(g); }
      this._env(g, t, 0.09, vel * 0.075, 0.6, 0.8, 0.18, t + dur); g.connect(lp); this._route(lp, 'pad'); this.busy.push(end); return;
    }
    if (tr === 'lead-blue' || tr === 'lead-red') { // 方波主旋律 + 延迟颤音
      const end = t + dur + 0.4, g = c.createGain(), lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = night ? 2400 : 3600;
      const o = this._osc(tr === 'lead-red' ? 'sawtooth' : 'square', f, t, end), o2 = this._osc('square', f * 1.003, t, end), og2 = c.createGain(); og2.gain.value = 0.35; o2.connect(og2).connect(g); o.connect(g);
      if (dur > 0.3) { const lfo = this._osc('sine', 5.6, t, end), lg = c.createGain(); lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.006, t + Math.min(0.35, dur)); lfo.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency); }
      this._env(g, t, 0.008, vel * 0.075, 0.25, 0.7, 0.06, t + dur * 0.95); g.connect(lp); this._route(lp, 'lead'); this.busy.push(end); return;
    }
    if (tr === 'arp') return this._fm(t, f, Math.min(dur, 0.14), vel, { mr: 2, i0: 1.8, i1: 0.2, it: 0.05, a: 0.002, d: 0.07, s: 0.25, rel: 0.05, vol: 0.12, cw: 'triangle' }, 'arp');
    if (tr === 'power') return this._fm(t, f, dur * 0.95, vel, { mr: 1, i0: 3.4, i1: 2.0, iA: 0.05, it: 0.15, a: 0.03, d: 0.3, s: 0.75, rel: 0.08, vol: 0.2, det: [-6, 6], lp: 3000 }, 'power'); // FM 铜管齐奏
    if (tr === 'counter') return this._fm(t, f, Math.max(dur, 0.4), vel, { mr: 3.5, i0: 3.5, i1: 0.3, it: 0.25, a: 0.002, d: 0.35, s: 0.15, rel: 0.3, vol: 0.12 }, 'counter'); // FM 钟琴
  }
  _noise(t, dur, type, freq, q, peak, decay, bus = 'drums') {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7; const g = c.createGain();
    g.gain.setValueAtTime(peak, t); g.gain.setTargetAtTime(0.0001, t + 0.002, decay); s.connect(f).connect(g); g.connect(this.pan[bus]); s.start(t, Math.random()); s.stop(t + dur); this.busy.push(t + dur);
  }
  _tone(t, f0, f1, sweep, peak, decay, type = 'sine') { const c = this.ctx, o = this._osc(type, f0, t, t + decay * 6), g = c.createGain(); o.frequency.exponentialRampToValueAtTime(f1, t + sweep); g.gain.setValueAtTime(peak, t); g.gain.setTargetAtTime(0.0001, t + 0.003, decay); o.connect(g).connect(this.pan.drums); this.busy.push(t + decay * 6); }
  drum(t, k, v) { // 短促的街机鼓组（GM 鼓位）
    if (k === 35 || k === 36) { this._tone(t, 155, 42, 0.07, 0.75 * v, 0.11); this._noise(t, 0.02, 'highpass', 2000, 0.7, 0.12 * v, 0.006); }
    else if (k === 38 || k === 40) { this._tone(t, k === 40 ? 230 : 190, 150, 0.04, 0.3 * v, 0.05, 'triangle'); this._noise(t, 0.25, 'bandpass', k === 40 ? 2600 : 1900, 0.8, 0.5 * v, 0.07); }
    else if (k === 37) this._noise(t, 0.05, 'bandpass', 3200, 3, 0.4 * v, 0.012);
    else if (k === 39) for (let i = 0; i < 3; i++) this._noise(t + i * 0.011, 0.12, 'bandpass', 1400, 1.5, 0.35 * v, i === 2 ? 0.05 : 0.008);
    else if (k === 42 || k === 44) this._noise(t, 0.08, 'highpass', 7500, 0.7, (k === 44 ? 0.12 : 0.18) * v, 0.018, 'hat');
    else if (k === 46) this._noise(t, 0.4, 'highpass', 7000, 0.7, 0.16 * v, 0.1, 'hat');
    else if (k === 49 || k === 57) this._noise(t, 1.6, 'highpass', 5200, 0.5, 0.22 * v, 0.45, 'hat');
    else if (k === 51) this._noise(t, 0.5, 'bandpass', 6500, 2, 0.12 * v, 0.15, 'hat');
    else if (k === 52) this._noise(t, 1.1, 'bandpass', 3800, 1.2, 0.22 * v, 0.3, 'hat');
    else if (k >= 41 && k <= 50) { const f = 70 + (k - 41) * 18; this._tone(t, f * 1.6, f, 0.12, 0.45 * v, 0.12); }
  }
  bell(t, k, vel, night) { // 价格音符：白天 FM 钟琴，夜晚柔和的玻璃音
    const f = mtof(k);
    if (night) this._fm(t, f, 0.25, vel, { mr: 2, i0: 1.2, i1: 0.1, it: 0.1, a: 0.004, d: 0.2, s: 0.1, rel: 0.18, vol: 0.09, cw: 'triangle' }, 'counter');
    else this._fm(t, f, 0.2, vel, { mr: 3.5, i0: 2.6, i1: 0.2, it: 0.12, a: 0.002, d: 0.18, s: 0.1, rel: 0.15, vol: 0.09 }, 'counter');
  }
}

// ---------- 引擎（接口与 WarMusic 相同，供 AudioController 驱动） ----------
const THEME = { sea: 'M1', islands: 'M1', coast: 'M1', plain: 'M2', desert: 'M2', snow: 'M2', factory: 'M3', port: 'M3', oil: 'M3', airbase: 'M4', city: 'M4' };
const AMB = { M1: 'A02', M2: 'A03', M3: 'A04', M4: 'A05' };
const STINGER = { surgeBlue: 'ST1', surgeRed: 'ST2', winBlue: 'ST3', winRed: 'ST4', whaleBlue: 'ST5', whaleRed: 'ST6', warning: 'ST7', bossDown: 'ST8', shipSunk: 'ST9', shieldBroken: 'ST10', biome: 'ST11' };
const LOOPS = ['P05', 'P08', 'P14', 'P15', 'E10', 'E12', 'W01', 'W06', 'G06', 'A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07-light', 'A07-storm', 'A09', 'A10'];
// 每类音效的音量、同时发声上限、最短间隔（毫秒）、随机音高幅度
const SFX = {
  P01: [0.5, 4, 55, 0.05], P02: [0.45, 3, 55, 0.04], P03: [0.4, 3, 110, 0.05], P04: [0.6, 4, 70, 0.05], P06: [0.6, 4, 60, 0.06], P07: [0.7, 1, 300, 0.02], P09: [0.6, 1, 300, 0.02],
  'P10-drop': [0.8, 1, 500, 0], 'P10-core': [0.9, 1, 500, 0], 'P10-wave': [0.9, 1, 500, 0], P11: [0.4, 3, 70, 0.08], P12: [0.6, 1, 800, 0], P13: [0.7, 1, 1500, 0.03], P16: [0.5, 1, 1600, 0.05],
  E01: [0.45, 3, 300, 0.06], E02: [0.35, 3, 300, 0.06], E03: [0.7, 1, 1400, 0.03], E04: [0.35, 4, 80, 0.06], E05: [0.45, 3, 140, 0.05], E06: [0.55, 2, 300, 0.04], E07: [0.6, 2, 600, 0.04], E08: [0.25, 2, 400, 0.08],
  'E09-single': [0.4, 3, 110, 0.05], 'E09-twin': [0.4, 3, 110, 0.05], 'E09-quad': [0.4, 3, 110, 0.05], 'E09-missile': [0.4, 3, 140, 0.05], 'E09-heavy': [0.5, 3, 140, 0.04], 'E09-laser': [0.4, 3, 140, 0.04],
  E11: [0.9, 1, 2000, 0], E13: [0.7, 1, 800, 0.02], E14: [0.35, 4, 40, 0.1], E15: [0.55, 5, 45, 0.06], 'E16-small': [0.55, 4, 60, 0.07], 'E16-mid': [0.65, 3, 90, 0.06], 'E16-large': [0.8, 2, 160, 0.05], E17: [0.45, 4, 80, 0.06],
  E18: [0.6, 2, 120, 0.05], E19: [0.95, 1, 1500, 0], W02: [0.5, 2, 150, 0.05], W03: [0.45, 2, 90, 0.07], W04: [0.95, 1, 1200, 0.02], W05: [0.6, 1, 800, 0.03], W07: [0.8, 1, 800, 0.03], W08: [0.6, 1, 800, 0.03],
  G01: [0.35, 2, 200, 0.06], G02: [0.4, 2, 300, 0.05], G03: [0.4, 2, 250, 0.05], G04: [0.4, 2, 250, 0.05], G05: [0.5, 3, 120, 0.06], 'A08-near': [0.8, 1, 1500, 0.04], 'A08-far': [0.7, 1, 1500, 0.04],
  U01: [0.35, 1, 300, 0.03], U02: [0.35, 1, 300, 0], U03: [0.3, 1, 60, 0.03], U04: [0.4, 1, 500, 0],
};
// 首屏先解码的音效，其余空闲时慢慢加载
const CORE = ['P01', 'P02', 'P04', 'P06', 'P11', 'P14', 'P15', 'E01', 'E02', 'E04', 'E14', 'E15', 'E16-small', 'E16-mid', 'E17', 'A01'];

export class AirEngine {
  constructor(ctx) {
    this.ctx = ctx; this.musicOn = false; this.sfxOn = false; this.volume = 0.75;
    this.state = { intensity: 0.3, bias: 0, surge: null };
    const c = ctx;
    this.master = c.createGain(); this.master.gain.value = 0.7;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -12; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.an = c.createAnalyser(); this.an.fftSize = 512; this._abuf = new Float32Array(512);
    this.master.connect(comp).connect(this.an).connect(c.destination);
    this.mus = c.createGain(); this.mus.gain.value = 0; this.mus.connect(this.master);
    this.duck = c.createGain(); this.duck.connect(this.mus);
    this.sfx = c.createGain(); this.sfx.gain.value = 0; this.sfx.connect(this.master);
    this.amb = c.createGain(); this.amb.gain.value = 0.9; this.amb.connect(this.sfx);
    this.verb = c.createConvolver(); this.verb.buffer = this._impulse(1.8, 2.6); const vg = c.createGain(); vg.gain.value = 0.32; this.verb.connect(vg).connect(this.duck);
    this.syn = new Synth(c, this.duck, this.verb);
    this.stg = new Synth(c, this.mus, this.verb); // 插曲走单独的声部（不受 duck 压低）
    this.songs = {}; this.buf = {}; this.last = {}; this.live = {}; this.loops = {};
    this.cur = null; this.nextT = 0; this.bar = 0; this.bpm = 144; this.lead = 'lead-blue'; this.tickK = 74; this.stepDur = 60 / 144 / 4;
    this.want = { theme: 'M1', boss: false }; this.queue = [];
    this._load();
  }
  _impulse(sec, decay) { const c = this.ctx, n = c.sampleRate * sec, b = c.createBuffer(2, n, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay); } return b; }
  async _load() {
    try {
      const man = this.man = await (await fetch(BASE + 'audio.json', { cache: 'no-cache' })).json();
      await Promise.all(man.music.map(async (m) => { try { this.songs[m.id] = bucket(parseMidi(await (await fetch(BASE + 'midi/' + m.file)).arrayBuffer()), m); } catch (e) { console.warn('MIDI 加载失败', m.file, e); } }));
      for (const k of CORE) await this._dec(k);
      const rest = Object.keys(man.sfx).filter((k) => !CORE.includes(k));
      const idle = () => { const k = rest.shift(); if (!k) return; this._dec(k).finally(() => setTimeout(idle, 30)); };
      setTimeout(idle, 800);
    } catch (e) { console.warn('空战版音频清单加载失败', e); }
  }
  _dec(key) { // 解码一组变体；AAC 编码器在开头加了几千个采样的前导，按原始长度算出偏移跳过（循环点也要对齐）
    if (this.buf[key] || !this.man || !this.man.sfx[key]) return Promise.resolve();
    const G = this.man.sfx[key], sr = this.man.sr; this.buf[key] = [];
    return Promise.all(G.v.map(async (v) => {
      try { const ab = await (await fetch(BASE + 'sfx/' + v.f)).arrayBuffer(), b = await this.ctx.decodeAudioData(ab), want = v.n * b.sampleRate / sr, extra = b.length - want;
        this.buf[key].push({ b, off: extra >= 1500 * b.sampleRate / sr ? 2112 / sr : 0, dur: want / b.sampleRate }); } catch (e) { /* 单个文件失败就少一个变体 */ }
    }));
  }
  // ---------- 音效 ----------
  play(key, o = {}) {
    if (!this.sfxOn || this.ctx.state !== 'running') return null;
    const vs = this.buf[key]; if (!vs) { this._dec(key); return null; } if (!vs.length) return null;
    const cfg = SFX[key] || [0.5, 3, 80, 0.05], now = performance.now(), L = (this.live[key] ||= []);
    if (!o.force && now - (this.last[key] || 0) < cfg[2]) return null;
    const t = this.ctx.currentTime; for (let i = L.length - 1; i >= 0; i--) if (L[i] < t) L.splice(i, 1);
    if (L.length >= cfg[1]) return null; this.last[key] = now;
    let vi = (Math.random() * vs.length) | 0; if (vs.length > 1 && vi === this['_v' + key]) vi = (vi + 1) % vs.length; this['_v' + key] = vi; // 不连续两次用同一个变体
    const V = vs[vi], s = this.ctx.createBufferSource(), g = this.ctx.createGain(), p = this.ctx.createStereoPanner();
    s.buffer = V.b; s.playbackRate.value = (o.rate || 1) * (1 + (Math.random() * 2 - 1) * cfg[3]);
    g.gain.value = cfg[0] * (o.vol ?? 1) * Math.pow(10, (Math.random() * 2 - 1) * 0.1); p.pan.value = o.x == null ? 0 : clamp((o.x * 2 - 1) * 0.7, -0.8, 0.8);
    s.connect(g).connect(p).connect(o.amb ? this.amb : this.sfx);
    const t0 = t + (o.delay || 0); s.start(t0, V.off, V.dur); L.push(t0 + V.dur / s.playbackRate.value);
    return s;
  }
  // 持续音：vol 为 0 时淡出，过一会儿停掉
  loop(key, vol, rate = 1) {
    let L = this.loops[key]; const t = this.ctx.currentTime;
    if (!L) { if (vol <= 0.001 || !this.sfxOn) return; const vs = this.buf[key]; if (!vs) { this._dec(key); return; } if (!vs.length) return;
      const V = pick(vs), s = this.ctx.createBufferSource(), g = this.ctx.createGain(); s.buffer = V.b; s.loop = true; s.loopStart = V.off; s.loopEnd = V.off + V.dur;
      g.gain.value = 0; s.connect(g).connect(key[0] === 'A' ? this.amb : this.sfx); s.start(t, V.off + Math.random() * V.dur * 0.9); L = this.loops[key] = { s, g, zero: 0 }; }
    L.g.gain.setTargetAtTime(vol, t, 0.25); L.s.playbackRate.setTargetAtTime(rate, t, 0.2);
    if (vol <= 0.001) { if (!L.zero) L.zero = t; else if (t - L.zero > 2) { try { L.s.stop(); } catch (e) {} delete this.loops[key]; } } else L.zero = 0;
  }
  // ---------- 配乐 ----------
  setState(st) { Object.assign(this.state, st); }
  setVolume(v) { this.volume = v; this.master.gain.setTargetAtTime(v * 0.9, this.ctx.currentTime, 0.05); }
  setMusic(on) { this.musicOn = on; this.mus.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.2); if (on) this.nextT = 0; }
  setSfx(on) { this.sfxOn = on; this.sfx.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.05); if (!on) for (const k of Object.keys(this.loops)) this.loop(k, 0); }
  level() { this.an.getFloatTimeDomainData(this._abuf); let e = 0; for (const v of this._abuf) e += v * v; return Math.sqrt(e / this._abuf.length); }
  priceTick(dir) { // 价格音符：在当前和弦的音里往上 / 往下走一步
    if (!this.cur || !this.musicOn) return; const now = performance.now(); if (now - (this._pt || 0) < 90) return; this._pt = now;
    const ch = chordTones(this.cur.song.chordsByBar[this.cur.abs] || 'Dm'), pool = []; for (let k = 72; k <= 93; k++) if (ch.includes(k % 12)) pool.push(k);
    let i = pool.findIndex((k) => k >= this.tickK); if (i < 0) i = pool.length - 1; i = clamp(i + (dir > 0 ? 1 : -1), 0, pool.length - 1); if ((i === 0 && dir < 0) || (i === pool.length - 1 && dir > 0)) i = clamp(i - dir * 3, 0, pool.length - 1);
    this.tickK = pool[i]; this.syn.bell(this.ctx.currentTime + 0.01, this.tickK, 0.5 + Math.random() * 0.2, this.night);
  }
  stinger(name, at) { // 插曲：在下一小节线插入（WARNING 立刻响，和警报同步）
    const base = STINGER[name]; if (!base || !this.musicOn) return;
    const ids = Object.keys(this.songs).filter((k) => k.startsWith(base + '-')); if (!ids.length) return;
    const S = this.songs[pick(ids)], now = at ?? this.ctx.currentTime, t = name === 'warning' || !this.cur ? now + 0.03 : Math.max(now + 0.03, this.nextT - 0.01);
    if (now - (this._stT || 0) < 1.2 && name !== 'warning') return; this._stT = now;
    const spb = 60 / S.bpm; let end = t;
    for (let bi = 0; bi < S.bars.length; bi++) for (const n of S.bars[bi]) { const tt = t + (bi * 4 + n.t) * spb; this.stg.note(n.tr, tt, n.k, n.v * 1.1, n.d * spb, this.night); end = Math.max(end, tt + n.d * spb); }
    const d = this.duck.gain; d.setTargetAtTime(0.45, t, 0.05); d.setTargetAtTime(1, end, 0.4);
  }
  _nextSection() {
    const w = this.want, c = this.cur, songId = w.boss ? (c && c.song.id.startsWith('MB') ? c.song.id : pick(['MB1', 'MB2'])) : w.theme, S = this.songs[songId];
    if (!S) return null;
    if (w.boss) {
      if (!c || c.song.id !== songId) return { song: S, sec: 'intro' };
      return { song: S, sec: c.sec === 'A' ? (Math.random() < 0.7 ? 'B' : 'A') : 'A' };
    }
    if (c && c.song.id.startsWith('MB')) { // Boss 退场：击破 → win，撤退 → retreat，然后回到地貌主题
      if (c.sec !== 'win' && c.sec !== 'retreat') return { song: c.song, sec: this.bossWon ? 'win' : 'retreat' };
      return { song: S, sec: 'A' };
    }
    if (!c || c.song.id !== songId) { if (c && c.sec !== 'end' && c.sec.indexOf('fill') !== 0 && Math.random() < 0.7) return { song: c.song, sec: pick(['fill1', 'fill2', 'fill3']) }; return { song: S, sec: 'A' }; } // 换主题前先来一个过门
    if (c.sec.indexOf('fill') !== 0 && Math.random() < 0.3) return { song: S, sec: pick(['fill1', 'fill2', 'fill3'].filter((k) => S.sec[k])) };
    const opts = ['A', 'B', 'C', 'D'].filter((k) => k !== c.sec && k !== c.prev && S.sec[k]); return { song: S, sec: pick(opts.length ? opts : ['A']) };
  }
  scheduleUntil(tEnd) {
    this._poll();
    if (!this.musicOn || !Object.keys(this.songs).length) return;
    const now = this.ctx.currentTime; if (this.nextT < now) this.nextT = now + 0.05;
    while (this.nextT < tEnd) {
      if (!this.cur || this.bar >= this.cur.song.sec[this.cur.sec][1]) { const prev = this.cur && this.cur.sec, n = this._nextSection(); if (!n) return; this.cur = { ...n, prev }; this.bar = 0; if (this.cur.song.id.startsWith('MB') && (n.sec === 'win' || n.sec === 'retreat')) this.bossWon = false; }
      const S = this.cur.song, abs = S.sec[this.cur.sec][0] + this.bar; this.cur.abs = abs;
      const st = this.state, I = clamp(st.intensity || 0, 0, 1), boss = S.id.startsWith('MB');
      this.bpm = S.bpm * (1 + (I - 0.45) * (boss ? 0.1 : 0.12) + (st.surge ? 0.02 : 0)); this.stepDur = 60 / this.bpm / 4; // 速度随活跃度：主题约 136～152、Boss 约 152～168 BPM
      const spb = 60 / this.bpm, b = st.bias || 0; if (b < -0.08) this.lead = 'lead-red'; else if (b > 0.08) this.lead = 'lead-blue';
      const on = { pad: 1, bass: 1, drums: I > 0.12 || boss, 'drums-hi': I > 0.62 || !!st.surge || (boss && I > 0.4), arp: I > 0.3 || boss, counter: I > 0.5 && I < 0.9, power: !!st.surge || I > 0.85 || (boss && I > 0.55), [this.lead]: I > 0.38 || boss || this.cur.sec === 'intro' };
      for (const n of S.bars[abs] || []) if (on[n.tr]) this.syn.note(n.tr, this.nextT + n.t * spb, n.k, n.v * (0.85 + I * 0.25), n.d * spb, this.night);
      this.nextT += 4 * spb; this.bar++;
    }
  }
  // 战场状态 → 主题 / Boss / 持续音（每 60 毫秒一次）
  _poll() {
    const B = this.bt; if (!B || !B.ready || !B.player) return;
    const night = B._night ? B._night() > 0.55 : false; this.night = night;
    const seg = B.ter ? B.ter.seg(B.scroll + B.H * 0.5).type : 'sea', theme = night ? 'M5' : THEME[seg] || 'M1';
    if (theme !== this.want.theme) { if (this.want.theme && !this.want.boss) this.stinger('biome'); this.want.theme = theme; }
    const boss = B.E.some((e) => e.kind === 'boss' && e.hp > 0); if (boss !== this.want.boss) { this.bar = 1e9; if (boss) this.nextT = Math.max(this.nextT, this.ctx.currentTime + 2.4); } this.want.boss = boss; // Boss 来 / 走：下一小节就换（来的时候先让 WARNING 响完）
    if (!this.sfxOn) return;
    const p = B.player, adv = p.adv || 0, W = B.WV ? [...B.WV.values()] : [];
    this.loop('P14', 0.32, 0.92 + clamp(adv, -1, 1) * 0.12); this.loop('P15', Math.max(0, adv) * 0.35, 1 + Math.max(0, adv) * 0.1);
    this.loop('P08', B.beams.length ? 0.55 : 0); this.loop('P05', B.PB.some((b) => b.kind === 'mis') ? 0.22 : 0);
    this.loop('E10', B.E.some((e) => e.kind === 'heavy' && e.y > 0) ? 0.3 : 0); this.loop('E12', boss ? 0.5 : 0);
    this.loop('W01', W.some((V) => V.side === 'red' && V.st === 'up') ? 0.28 : 0); this.loop('W06', W.some((V) => V.side === 'blue' && V.st === 'up') ? 0.22 : 0);
    this.loop('G06', B.G.some((g) => g.hp <= 0 && g.burn > 0) ? 0.15 : 0);
    const wx = B.wxv || {}, A = AMB[theme] || AMB[THEME[seg]] || 'A02';
    this.loop('A01', 0.55); for (const k of ['A02', 'A03', 'A04', 'A05']) this.loop(k, !night && k === A ? 0.5 : 0); this.loop('A06', night ? 0.5 : 0);
    this.loop('A07-light', clamp(wx.storm * 2, 0, 1) * (1 - clamp((wx.storm - 0.5) * 2, 0, 1)) * 0.6); this.loop('A07-storm', clamp((wx.storm - 0.4) * 1.8, 0, 1) * 0.7);
    this.loop('A09', clamp(wx.erupt || 0, 0, 1) * 0.5); this.loop('A10', clamp(wx.glory || 0, 0, 1) * 0.4);
  }
}

// 控制器：生命周期沿用 AudioController（iOS 解锁、后台暂停），把引擎换成空战版，并把战场事件接到音效
export class AirAudio extends AudioController {
  attach(battle) { this.bt = battle; battle.snd = this; if (this.engine) this.engine.bt = battle; }
  _ensure() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.engine = new AirEngine(this.ctx); this.engine.bt = this.bt;
    this.ctx.onstatechange = () => { if (this.running) this.engine.nextT = 0; this.onstate && this.onstate(this.ctx.state); };
    document.addEventListener('visibilitychange', () => this._vis());
  }
  _apply() { // 音效也要定时器（持续音、环境底噪随战场状态变化）
    const { music, sfx, volume } = this.want, e = this.engine;
    e.setVolume(volume); if (music !== e.musicOn) e.setMusic(music); e.setSfx(sfx);
    if ((music || sfx) && !this.timer) this.timer = setInterval(() => { if (this.running) this.engine.scheduleUntil(this.ctx.currentTime + 0.4); }, 60);
    if (!music && !sfx && this.timer) { clearInterval(this.timer); this.timer = null; }
    if (!music && !sfx) setTimeout(() => { if (!this.engine.musicOn && !this.engine.sfxOn) this.ctx.suspend(); }, 400);
  }
  get _ok() { return this.engine && this.running; }
  // 战场直接调用（shmup.js 的 this.snd.fx('P04', x)）；x = 画面横向位置 0～1
  fx(key, x, o) { if (this._ok) this.engine.play(key, { ...o, x }); }
  stinger(name) { if (this._ok) this.engine.stinger(name); }
  explode(x, power) { // 分层爆炸：起爆 × 主体（按大小）× 碎片余响，各层独立选变体
    if (!this._ok) return; const e = this.engine;
    if (power < 0.75) { e.play('E15', { x, vol: 0.7 }); e.play('E16-small', { x, vol: 0.6 }); return; }
    e.play('E15', { x }); e.play(power < 1.6 ? 'E16-small' : power < 2.8 ? 'E16-mid' : 'E16-large', { x }); if (power >= 1.2) e.play('E17', { x, delay: 0.06 });
  }
  bossIn() { if (this._ok) { this.engine.play('E11', { force: true }); this.engine.stinger('warning'); } }
  bossDown(x) { if (this._ok) { this.engine.bossWon = true; this.engine.play('E19', { x, force: true }); this.engine.stinger('bossDown'); } }
  // 与陆战版相同的接口：空战版里大部分由战场直接触发，这里只保留插曲和天气
  cast() {} boom() {} crumble() {} vanish() {} castleFall() {}
  whale(side) { if (this._ok) this.engine.stinger(side === 'blue' ? 'whaleBlue' : 'whaleRed'); }
  surge(side) { if (this._ok) { this.engine.stinger(side === 'blue' ? 'surgeBlue' : 'surgeRed'); if (side === 'red') this.engine.play('E03'); } }
  fanfare(side) { if (this._ok) this.engine.stinger(side === 'blue' ? 'winBlue' : 'winRed'); }
  weather(ev, delay = 0) { if (this._ok && ev === 'thunder') this.engine.play(Math.random() < 0.5 ? 'A08-near' : 'A08-far', { delay: (delay || 0) + 0.3 + Math.random() * 0.8, x: Math.random() }); }
  rain() {}
  bpm() { return this.engine ? Math.round(this.engine.bpm) : 0; }
}
