# Crypto War 空战素材包 03

本包可独立使用。透明 PNG 供任意引擎读取，Canvas 2D 调用层适用于网页游戏。所有单位使用固定配色。下文示例中的坐标都是逻辑画布像素。

## 先看效果

单文件 `Crypto-War-Flight-Deck.html` 内嵌预览图，保存后用浏览器打开即可试飞。可切换四艘母舰、手动试射每种武器、放出舰载机、点击舰体制造局部命中、快进舰龄或击毁母舰。拖动战区下半部可移动「侧风」。关闭「自动交战」适合检查单项效果。

`example/index.html` 使用正式 PNG 与同一套运行代码，适合本地开发服务器。进入素材包目录后运行 `python3 -m http.server 8000`，再打开 `http://localhost:8000/example/`。单文件试飞场内嵌的预览贴图经过缩小，接入游戏请取各素材目录的原尺寸 PNG。

## 舰队和武器

| 单位与 ID | 主动攻击及其 ID | 舰载机 |
|---|---|---|
| 买方 C 侧风 `sidewind` | 双翼穿针 `c-needle`、回旋月刃 `c-arc`、追踪导弹 `c-missile`、贯穿离子束 `c-beam` | — |
| 卖方 3 铁幕 `iron` | 交替重炮 `iron-salvo`、扇面燃烧弹 `iron-scatter`、熔炉热束 `iron-furnace` | 铁隼、双脊轰炸机 |
| 卖方 4 白垒 `ivory` | 三门方阵 `ivory-gate`、空爆金星 `ivory-flak`、金芒交叉扇 `ivory-fan` | 白矢、金门炮艇 |
| 卖方 5 夜镰 `scythe` | 弯轨镰刃 `scythe-hook`、菱晶齐刺 `scythe-lance`、环蚀螺旋 `scythe-orbit` | 紫刃、钩翼 |
| 卖方 6 潮鲸 `whale` | 逐流重雷 `whale-torpedo`、滞留裂雷 `whale-mine`、三叉潮矛 `whale-harpoon` | 铜鳍、叉尾鳐 |

四艘母舰各有两个机库挂点和两张专属舰载机贴图。每次出舱依次轮换机库及机型，同批两机相隔 0.28 秒。离库后两侧展开，自动寻找敌方目标、开火，能单独被击落。母舰击毁后，已出舱飞机会继续战斗，尚未出舱的任务随母舰取消。

## 在网页中调用

把整个包保留目录结构，放进项目的 `assets/combat/`。下面的片段可以直接放进游戏页面。游戏可以自行决定何时开火、派机或结算命中。

```html
<canvas id="battle" width="480" height="650"></canvas>
<script src="./assets/combat/combat.js"></script>
<script type="module">
const kit = await CryptoCombat.load({base: "./assets/combat/"});
const arena = kit.create({width: 480, height: 650, timeDamage: true});
const ctx = document.getElementById("battle").getContext("2d");
const player = arena.spawn("sidewind", 240, 565);
const boss = arena.spawn("iron", 240, 145);
arena.fire(player, "c-missile");
arena.fire(boss, "iron-scatter");
arena.launch(boss, 2);

let previous = performance.now();
function render(now) {
  arena.update(Math.min((now - previous) / 1000, 0.08));
  previous = now;
  ctx.clearRect(0, 0, 480, 650);
  arena.draw(ctx);
  requestAnimationFrame(render);
}
requestAnimationFrame(render);
</script>
```

主循环把地形画在 `arena.draw(ctx)` 之前。移动玩家可直接写 `player.x` 和 `player.y`。创建母舰时传入 `{auto:true}` 会自动轮换三种舰炮并定时派机。默认按需开火。自动模式使用的射击间隔属于演示参数，可由现有游戏自己的调度替代。

| 调用 | 作用 |
|---|---|
| `kit.data.units.iron` | 读取贴图、血量、炮口、机库、伤损位置、可用攻击 ID |
| `arena.spawn(type,x,y,{width,hp,auto})` | 生成单位，以中心为原点，自定义显示宽度和血量 |
| `arena.fire(unit,attackId)` | 从该机型配置的炮位发射，一次调用完成连发、追踪、分裂或持续光束 |
| `arena.launch(boss,2)` | 从机库依次放飞 2 架小飞机，可在 `launch` 事件中取得实际出舱的单位 |
| `arena.point(unit,unit.def.hangars[0])` | 把机库挂点换算成屏幕位置，可接自己的动画、光照或音效 |
| `arena.contains(unit,x,y)` | 查询给定点是否命中单位的不透明区域，保留夜镰的镂空 |
| `arena.hit(unit,damage,x,y,"ionhit")` | 在指定世界坐标播放命中效果并扣血。最后一项可用 `impact`、`ionhit` 或 `voidhit` |
| `arena.hit(boss,boss.hp)` | 触发母舰连锁殉爆、中心大爆炸、碎片和退场 |
| `arena.clear()` | 移除所有单位、弹体、特效与待执行任务 |

已有弹道和订单结算系统可以在 `kit.create({collisions:false})` 后主动调用 `hit`。默认碰撞按弹体中心或光束沿线采样舰体透明度。构造时传入 `onEvent(event)` 可监听 `spawn`、`fire`、`launch`、`split`、`hit`、`damage-stage` 和 `destroyed`。时间参数均为秒，方向角 0 为上，π 为下。

## 战损、命中和击毁

| 外观 | 血量比例 | 默认舰龄 | 画面变化 |
|---|---|---|---|
| 完好 · 0 | 大于 75% | 0 秒 | 原始装甲 |
| 轻损 · 1 | ≤75% | 18 秒 | 局部弹坑、焦痕、间歇轻烟 |
| 中损 · 2 | ≤50% | 36 秒 | 多处裂口、露出的内部机件、火星和持续烟团 |
| 重损 · 3 | ≤25% | 54 秒 | 更大的烧穿区域、裸露线路和多点烟火 |
| 击毁 | 0 | 由生命值触发 | 舰上多个位置依次爆炸，最后中心爆炸并抛出碎片 |

舰龄和血量取触发得较早、程度较重的一档。舰龄推进外观，血量由命中驱动。所有战损帧尺寸、中心和外轮廓透明通道逐像素对齐。切换帧时炮口、机库和碰撞位置一致。只想由订单强度或血量推进时，设置 `timeDamage:false`。每艘舰的阈值可在 `combat.json → units → 机型 → damage` 中单独修改。

## 资源目录

| 路径 | 内容 |
|---|---|
| `player/` | 「侧风」完整图和左浮翼、中央机身、右浮翼三张同画布分层，支持自行编排侧移 |
| `ships/` | 四种母舰的完好、轻损、中损和重损，共 16 张原位切换 PNG |
| `escorts/` | 八架舰载机的独立 PNG。每种母舰的 `-scout` 与 `-heavy` 各一架 |
| `ammo/` | 15 张弹体及光束贴图，包含针弹、回旋刃、炮弹、聚簇弹、方弹、星芒、菱晶、镰刃、紫环、鱼雷、刺雷、叉矛、导弹和两色光束 |
| `decals/` | 六张独立损伤贴花，可自行叠加弹坑、裂纹和破舱 |
| `fx/` | 普通、离子、紫能命中序列，母舰大爆炸序列，碎片、烟团、炮口与出舱闪光 |
| `combat.json` | 全部素材相对路径、像素尺寸、动画帧数、武器行为、挂点、伤损阈值 |
| `combat.js` | 零外部依赖的 Canvas 2D 调用层 |
| `example/` | 使用正式 PNG 的试飞场和海港背景 |

PNG 使用直通透明度（RGBA）。伤损贴花、舰体和烟团使用正常混合。标为 `blend:"add"` 的光束和闪光使用加法混合。序列图横排等宽切片。10 帧命中建议约 15–18 fps，12 帧大爆炸建议约 12 fps，8 格碎片条按单格随机或轮换取样。游戏运行时可按效果寿命调整帧速。

`guns`、`emitter`、`hangars`、`zones` 都是相对于完整 PNG 的 0–1 坐标，左上角为原点。对应原尺寸像素坐标另存于 `anchorsPx`。向上飞的「侧风」与向下进场的卖方单位已经按游戏朝向绘制。
