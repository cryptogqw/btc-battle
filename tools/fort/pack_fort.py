# 盘口城墙 / 箭塔 / 战场遗留 / 攻城部队 / 城堡受损 / 战报素材 → 游戏图集（assets/fort/）
# 用法：Blender -b --factory-startup -P pack_fort.py -- <素材根目录（含 01-walls … 05-towers-and-reports）> <仓库根目录>
# 素材都是透明底 PNG，各包里的 manifest.json 给出锚点、变体框、帧尺寸
import bpy, sys, os, json
import numpy as np
SRC, REPO = sys.argv[sys.argv.index('--') + 1:][:2]
OUT = os.path.join(REPO, 'assets', 'fort'); os.makedirs(OUT, exist_ok=True)
TMP = os.path.join(OUT, '_tmp'); os.makedirs(TMP, exist_ok=True)
bpy.context.scene.view_settings.view_transform = 'Standard'; bpy.context.scene.view_settings.look = 'None'

def load(p):
    im = bpy.data.images.load(p); w, h = im.size
    a = np.array(im.pixels[:], np.float32).reshape(h, w, 4)[::-1].copy(); bpy.data.images.remove(im); return a
def man(pack): return json.load(open(os.path.join(SRC, pack, 'manifest.json')))
def resize(a, s):  # 预乘 alpha 后先整数倍平均、再双线性，缩小时边缘干净
    h, w = a.shape[:2]; k = max(1, int(1 / s / 1.5))
    pm = a.copy(); pm[..., :3] *= pm[..., 3:4]
    if k >= 2: hh, ww = (h // k) * k, (w // k) * k; pm = pm[:hh, :ww].reshape(hh // k, k, ww // k, k, 4).mean((1, 3)); s *= k; h, w = pm.shape[:2]
    nh, nw = max(1, round(h * s)), max(1, round(w * s))
    yi = (np.arange(nh) + 0.5) / s - 0.5; xi = (np.arange(nw) + 0.5) / s - 0.5
    y0 = np.clip(np.floor(yi).astype(int), 0, h - 1); x0 = np.clip(np.floor(xi).astype(int), 0, w - 1); y1 = np.clip(y0 + 1, 0, h - 1); x1 = np.clip(x0 + 1, 0, w - 1)
    fy = np.clip(yi - np.floor(yi), 0, 1)[:, None, None]; fx = np.clip(xi - np.floor(xi), 0, 1)[None, :, None]
    o = pm[y0][:, x0] * (1 - fy) * (1 - fx) + pm[y0][:, x1] * (1 - fy) * fx + pm[y1][:, x0] * fy * (1 - fx) + pm[y1][:, x1] * fy * fx
    al = o[..., 3:4]; o[..., :3] = np.where(al > 1e-4, o[..., :3] / np.maximum(al, 1e-4), 0); return o
def bbox(alpha, th=0.03):
    ys, xs = np.where(alpha > th); return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
def bleed(a):  # 透明像素的颜色向外扩散，避免缩小 / mipmap 时边缘发黑
    out = a.copy(); known = a[..., 3] > 0.02
    for _ in range(4):
        acc = np.zeros(a.shape[:2] + (3,), np.float32); cnt = np.zeros(a.shape[:2], np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sk = np.roll(known, (dy, dx), (0, 1)); sc = np.roll(out[..., :3], (dy, dx), (0, 1))
            acc += sc * sk[..., None]; cnt += sk
        new = (~known) & (cnt > 0); out[new, :3] = acc[new] / cnt[new][:, None]; known = known | new
    return out
def save_webp(a, name, q=80):
    h, w = a.shape[:2]; im = bpy.data.images.new(name, w, h, alpha=True); im.alpha_mode = 'STRAIGHT'
    im.pixels = np.ascontiguousarray(bleed(a)[::-1]).ravel(); p = os.path.join(TMP, name + '.png'); im.filepath_raw = p; im.file_format = 'PNG'; im.save(); bpy.data.images.remove(im)
    im = bpy.data.images.load(p); st = bpy.context.scene.render.image_settings
    st.file_format = 'WEBP'; st.color_mode = 'RGBA'; st.quality = q
    im.save_render(os.path.join(OUT, name + '.webp'), scene=bpy.context.scene); bpy.data.images.remove(im); print('saved', name, w, h)
class Atlas:  # 简单的货架式装箱
    def __init__(self, maxw=2048, pad=3): self.maxw, self.pad, self.items = maxw, pad, []
    def add(self, key, img): self.items.append((key, img))
    def build(self, name):
        x = y = rowh = 0; pos = {}; p = self.pad
        for key, img in sorted(self.items, key=lambda t: -t[1].shape[0]):
            h, w = img.shape[:2]
            if x + w + p > self.maxw: x = 0; y += rowh + p; rowh = 0
            pos[key] = (x, y, w, h); x += w + p; rowh = max(rowh, h)
        W = max(px + pw for px, py, pw, ph in pos.values()); H = y + rowh
        at = np.zeros((H, W, 4), np.float32)
        for key, img in self.items: px, py, pw, ph = pos[key]; at[py:py + ph, px:px + pw] = img
        save_webp(at, name); return {k: list(v) for k, v in pos.items()}, [W, H]
def blobs(a, step=4, min_px=60):  # 一张图里散放的多个小物件 → 各自的框
    m = a[..., 3] > 0.2; h, w = m.shape; gh, gw = (h + step - 1) // step, (w + step - 1) // step
    pad = np.zeros((gh * step, gw * step), bool); pad[:h, :w] = m; g = pad.reshape(gh, step, gw, step).any((1, 3))
    lab = np.zeros(g.shape, np.int32); cur = 0; boxes = []
    for y0, x0 in zip(*np.where(g)):
        if lab[y0, x0]: continue
        cur += 1; st = [(y0, x0)]; lab[y0, x0] = cur; pts = []
        while st:
            yy, xx = st.pop(); pts.append((yy, xx))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = yy + dy, xx + dx
                    if 0 <= ny < gh and 0 <= nx < gw and g[ny, nx] and not lab[ny, nx]: lab[ny, nx] = cur; st.append((ny, nx))
        if len(pts) * step * step < min_px: continue
        ys = [p[0] for p in pts]; xs = [p[1] for p in pts]
        boxes.append((min(xs) * step, min(ys) * step, min(w, (max(xs) + 1) * step), min(h, (max(ys) + 1) * step)))
    return boxes

meta = {}
# ---------- 1. 城墙 + 箭塔 + 倒塌碎块 ----------
WS, TS, DS = 0.4, 0.32, 0.2
at = Atlas(); wm = man('01-walls')['assets']; walls = {}
for side in ('H', 'O'):
    for tier in (1, 2, 3):
        key = f'W-{side}{tier}'; ims = {st: load(os.path.join(SRC, '01-walls', f'{key}-{st}.png')) for st in 'abc'}
        x0, y0, x1, y1 = bbox(np.maximum.reduce([ims[s][..., 3] for s in 'abc']))
        ax, ay = wm[key + '-a']['anchorPx']; _, ay0, _, ay1 = bbox(ims['a'][..., 3])
        for s in 'abc': at.add(f'{key}-{s}', resize(ims[s][y0:y1, x0:x1], WS))
        walls[key] = {'ax': round((ax - x0) * WS, 1), 'ay': round((ay - y0) * WS, 1), 'hA': round((ay - ay0) * WS, 1), 'soldiers': wm[key + '-a']['intactDrawHeightInSoldiers']}
tm = man('05-towers-and-reports')['assets']; towers = {}
for side in ('H', 'O'):
    key = f'T-{side}'; ims = {st: load(os.path.join(SRC, '05-towers-and-reports', f'{key}-{st}.png')) for st in 'abc'}
    x0, y0, x1, y1 = bbox(np.maximum.reduce([ims[s][..., 3] for s in 'abc']))
    ax, ay = tm[key + '-a']['anchorPx']; _, ay0, _, _ = bbox(ims['a'][..., 3])
    for s in 'abc': at.add(f'{key}-{s}', resize(ims[s][y0:y1, x0:x1], TS))
    towers[key] = {'ax': round((ax - x0) * TS, 1), 'ay': round((ay - y0) * TS, 1), 'hA': round((ay - ay0) * TS, 1),
                   'archer': {s: [round((tm[f'{key}-{s}']['archerFeetPx'][0] - x0) * TS, 1), round((tm[f'{key}-{s}']['archerFeetPx'][1] - y0) * TS, 1)] for s in 'ab'}}
debris = {}
for i in range(1, 5):
    a = load(os.path.join(SRC, '01-walls', f'W-D{i}.png')); debris[f'D{i}'] = []
    for j, (x0, y0, x1, y1) in enumerate(blobs(a)):
        k = f'W-D{i}-{j}'; at.add(k, resize(a[y0:y1, x0:x1], DS)); debris[f'D{i}'].append(k)
frames, size = at.build('walls')
meta['walls'] = {'frames': frames, 'size': size, 'walls': walls, 'towers': towers, 'debris': debris}

# ---------- 2. 战场遗留（平铺在地上的小贴图）----------
GS = 0.4; at = Atlas(); gm = man('02-ground')['assets']; ground = {}
for key, g in gm.items():
    a = load(os.path.join(SRC, '02-ground', g['file'])); ground[key] = []
    for j, (x, y, w, h) in enumerate(g['variantsXYWH']):
        k = f'{key}-{j}'; at.add(k, resize(a[y:y + h, x:x + w], GS)); ground[key].append(k)
frames, size = at.build('ground')
meta['ground'] = {'frames': frames, 'size': size, 'sets': ground}

# ---------- 3. 攻城部队（每个单位两行：行进 / 攻击）----------
SS = 0.25; sm = man('04-siege')['actions']; units = {}
UNITS = {'ram': ('S-H1-march', 'S-H1-strike'), 'ladder': ('S-H2-march', 'S-H2-raise'), 'catapult': ('S-O1-march', 'S-O1-fire'), 'beast': ('S-O2-march', 'S-O2-strike')}
rows = []; y = 0
for u, acts in UNITS.items():
    fr = []
    for act in acts:
        d = sm[act]; a = load(os.path.join(SRC, '04-siege', d['sheet'])); fw, fh = d['frameWidth'], d['frameHeight']
        fr.append([a[:fh, i * fw:(i + 1) * fw] for i in range(d['frames'])])
    x0, y0, x1, y1 = bbox(np.maximum.reduce([f[..., 3] for row in fr for f in row]))
    cells = [[resize(f[y0:y1, x0:x1], SS) for f in row] for row in fr]; ch, cw = cells[0][0].shape[:2]
    ax, ay = sm[acts[0]]['anchorPx']; _, cy0, _, _ = bbox(fr[0][0][..., 3])
    units[u] = {'y': y, 'cw': cw, 'ch': ch, 'ax': round((ax - x0) * SS, 1), 'ay': round((ay - y0) * SS, 1), 'hA': round((ay - cy0) * SS, 1),
                'facing': sm[acts[0]]['facing'], 'clips': {}}
    for r, (act, row) in enumerate(zip(acts, cells)):
        units[u]['clips'][act.split('-')[-1]] = {'row': r, 'n': len(row), 'ms': sm[act]['durationsMs'], 'loop': sm[act]['loop']}
        rows.append((y, row)); y += ch + 3
    units[u]['h'] = ch
W = max(sum(c.shape[1] + 3 for c in row) for _, row in rows); stone = resize(load(os.path.join(SRC, '04-siege', 'S-O3.png')), 0.09)
H = y + stone.shape[0]; at = np.zeros((H, W, 4), np.float32)
for yy, row in rows:
    x = 0
    for c in row: at[yy:yy + c.shape[0], x:x + c.shape[1]] = c; x += c.shape[1] + 3
at[y:y + stone.shape[0], :stone.shape[1]] = stone
save_webp(at, 'siege'); meta['siege'] = {'size': [W, H], 'units': units, 'stone': [0, y, stone.shape[1], stone.shape[0]]}

# ---------- 4. 城堡受损：按 tools/bg/bg_build.py 的方法去掉天空，只取城堡 / 要塞两块 ----------
def shift(m, dy, dx):
    h, w = m.shape[:2]; p = np.pad(m, ((1, 1), (1, 1)) + ((0, 0),) * (m.ndim - 2), mode='edge'); return p[1 + dy:1 + dy + h, 1 + dx:1 + dx + w]
def blur(x, r):
    for _ in range(r): x = (x + shift(x, 1, 0) + shift(x, -1, 0) + shift(x, 0, 1) + shift(x, 0, -1)) / 5
    return x
def geo(seed, allow, n=4000):
    for it in range(n):
        nx = (seed | shift(seed, 1, 0) | shift(seed, -1, 0) | shift(seed, 0, 1) | shift(seed, 0, -1)) & allow
        if (nx == seed).all(): break
        seed = nx
    return seed
def sky_mask(a, YLIM):
    b = blur(a[..., :3], 1); g = np.zeros(a.shape[:2], np.float32)
    for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)): g = np.maximum(g, np.abs(b - shift(b, dy, dx)).sum(-1))
    smooth = g < 0.045; smooth[YLIM:] = False
    seed = np.zeros_like(smooth); seed[3] = smooth[3]
    return geo(seed, smooth)
def pushpull(img, known):
    levels = [(img * known[..., None], known.astype(np.float32))]
    while max(levels[-1][1].shape) > 1:
        c, w = levels[-1]; h2, w2 = (c.shape[0] + 1) // 2, (c.shape[1] + 1) // 2
        cp = np.zeros((h2 * 2, w2 * 2, c.shape[2]), np.float32); wp = np.zeros((h2 * 2, w2 * 2), np.float32)
        cp[:c.shape[0], :c.shape[1]] = c; wp[:w.shape[0], :w.shape[1]] = w
        levels.append((cp.reshape(h2, 2, w2, 2, -1).sum((1, 3)), wp.reshape(h2, 2, w2, 2).sum((1, 3))))
    c, w = levels[-1]; cur = c / np.maximum(w, 1e-6)[..., None]
    for c, w in reversed(levels[:-1]):
        up = np.repeat(np.repeat(cur, 2, 0), 2, 1)[:c.shape[0], :c.shape[1]]; up = blur(up, 1)
        own = c / np.maximum(w, 1e-6)[..., None]; k = np.clip(w, 0, 1)[..., None]
        cur = own * k + up * (1 - k)
    return cur
YH, YLIM = 436, 452; PIECES = {'castle': (0, 720, 0, 60), 'fort': (860, 1568, 60, 0)}
dmg = {'day': {}, 'night': {}}; atl = {v: np.zeros((YLIM * 3, 720 + 708 + 3, 4), np.float32) for v in dmg}
for n in (1, 2, 3):
    D = load(os.path.join(SRC, '03-castle-damage', f'B-{n}-day.png'))[:, :1568]; N = load(os.path.join(SRC, '03-castle-damage', f'B-{n}-night.png'))[:, :1568]
    sd, sn = sky_mask(D, YLIM), sky_mask(N, YLIM)
    both = ~(sd | sn); both[:120, :88] = False; both[YLIM - 20:] = True
    sc = np.zeros_like(both); sc[-1] = True; sc = geo(sc, both)
    hole = ~sc; top = np.zeros_like(hole); top[:4] = hole[:4]; reach = geo(top, hole); sc |= ~reach
    alpha = blur(sc.astype(np.float32), 1); alpha[YH:YLIM] *= np.linspace(1, 0, YLIM - YH)[:, None] ** 0.7; alpha[YLIM:] = 0
    for v, A in (('day', D), ('night', N)):
        L = A.copy(); L[..., 3] = alpha
        inner = pushpull(A[..., :3], sc & (blur(sc.astype(np.float32), 2) > 0.99)); edge = (alpha > 0) & (alpha < 1); L[edge, :3] = inner[edge]
        ox = 0
        for pn, (x0, x1, fl, fr_) in PIECES.items():
            p = L[:YLIM, x0:x1].copy(); w = x1 - x0; f = np.ones(w, np.float32)
            if fl: f[:fl] = np.linspace(0, 1, fl)
            if fr_: f[-fr_:] = np.minimum(f[-fr_:], np.linspace(1, 0, fr_))
            p[..., 3] *= f[None, :]; atl[v][(n - 1) * YLIM:n * YLIM, ox:ox + w] = p
            dmg[v][f'{pn}{n}'] = [ox, (n - 1) * YLIM, w, YLIM]; ox += w + 3
for v in dmg: save_webp(atl[v], f'dmg_{v}', 78)
meta['dmg'] = dmg

# ---------- 5. 每日战报：卷轴底图、胜方徽章 ----------
for key, w in (('R-1', 992), ('R-2', 320), ('R-3', 320)):
    a = load(os.path.join(SRC, '05-towers-and-reports', key + '.png')); x0, y0, x1, y1 = bbox(a[..., 3]); a = a[y0:y1, x0:x1]
    save_webp(resize(a, w / a.shape[1]) if a.shape[1] > w else a, key.lower().replace('-', ''), 82)
json.dump(meta, open(os.path.join(OUT, 'fort.json'), 'w'), separators=(',', ':'))
import shutil; shutil.rmtree(TMP)
print('DONE')
