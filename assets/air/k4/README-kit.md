# Crypto War · 地表与战场遗迹

这个包可以单独用于地形渲染，也可以叠加到「侧风出击」的战斗层。试飞场已经接好战机击落、母舰击毁和地貌切换事件。

## 先试飞

用浏览器打开 `Crypto-War-Terrain-Flight-Deck.html`，即可离线查看。选择「只看地表」可以暂时隐藏交战机体，单独检查像素地表、坠机轨迹和遗迹。「定位 ₿ 遗迹」与「定位战舰残骸」直接把目标移到视野内。在同一地貌击毁过母舰时，定位按钮优先显示最近一处实际坠毁地点。

在战斗模式选择「击毁母舰」，当地会留下该舰型的重残骸。浏览器允许本地存储时，重新打开同一版本的试飞场也能找回实际坠舰记录。游戏宿主可以自行使用下文的存档接口管理多局记录。

## 资源一览

| 目录 | 资产 | 格式 |
|---|---|---|
| `ground/maps` | 红沙荒漠、炼油工业区、废弃机场、风蚀草原、翡翠密林、珊瑚群岛、深蓝外海、白浪海岸、旧货运港、暮色城区、极地冰原 | 11 张 240 × 720 索引色 PNG，每张最多 56 色 |
| `ground/masks` | 和上述地图同尺寸、同方向的海陆遮罩 | 11 张单色 PNG，白为海、黑为陆 |
| `ground/relics` | 沙埋铜碑、苔蚀铜像、半沉铜币碑、雪埋石碑。断边、沙石、泡沫或积雪随造型绘入 | 4 张透明 PNG |
| `ground/hulks` | 铁幕断裂装甲、白垒塌陷甲板、夜镰断翼、潮鲸断裂节舱 | 4 张透明 PNG |
| `ground/falling` | 残缺红色机体、象牙色断翼、紫色座舱、铜绿色引擎、银色尾翼、裸露机身骨架 | 6 张透明 PNG |
| `ground/fx` | 水花、尘爆、海面泡沫、烟团、火星、投影、撞痕，以及适配沙、草、工业地面、雪的遮盖碎屑 | 11 张透明 PNG，其中水花与尘爆均为 4 帧横排 |
| `ground/terrain.json` | PNG 路径与尺寸、顺序、海陆遮罩映射、遗迹的坐标和显示尺寸、舰型与碎片类型 | UTF-8 JSON |
| `ground/terrain.js` | 绘制、滚动、自动坠落、碰撞收尾、坠舰记录 | Canvas 2D，无外部依赖 |

正式资源共 **47 张 PNG**。绘制地图和环境物时关闭图像平滑，保留台阶状边缘。若在其它引擎使用，纹理过滤选择 Nearest 或 Point。深浅为地图原始配色，玩家、弹幕和爆炸都能绘制在地表之上。

## 加到自己的游戏

把整个 `ground/` 放在网页旁，使用本地开发服务器或现有游戏服务器打开。包内 `开发试飞场.html` 会从该目录读取资源，适合调整 PNG 和配置。单文件试飞场内嵌了资源，改动外部 PNG 后请打开开发版查看。

```html
<canvas id="battle" width="480" height="650"></canvas>
<script src="./ground/terrain.js"></script>
<script type="module">
const assets = await CryptoGround.load({base: "./ground/"});
const layer = assets.create({
  width: 480, height: 650, scrollSpeed: 42,
  startSector: "dunes", ambientFalls: true, seed: 4242
});
const ctx = document.getElementById("battle").getContext("2d");
let previous = performance.now();

function render(now) {
  const seconds = Math.min((now - previous) / 1000, 0.08);
  previous = now;
  layer.update(seconds);
  layer.drawGround(ctx);  // 地底、雕像、舰骸、坠落物的地面投影
  layer.drawAir(ctx);     // 空中残骸、烟迹、落点特效
  // 在此绘制游戏原有的飞机、弹幕与 HUD。
  requestAnimationFrame(render);
}
requestAnimationFrame(render);
</script>
```

### 接旧版战斗包

创建既有战斗场景时，把战斗事件交给地表层。旧的音效和计分监听可在同一回调中继续调用。试飞场已完成此接线。

```javascript
const arena = combatKit.create({
  width: 480, height: 650,
  onEvent(event) {
    layer.onCombatEvent(event);
  }
});
```

舰载机被击落时，地表层会按机型放出碎片。母舰被击毁时，先放出两个翻滚部件，约 0.95 秒后在原地点留下对应的残骸。海上残舰半沉，陆上残舰叠加撞痕和地面碎屑。已记录的遗址随地图滚动，重访同一坐标可以再次看见。

### 单独调用

| 操作 | 示例 |
|---|---|
| 切换地貌 | `layer.setSector("coast")` |
| 查询某个屏幕位置下方是海还是陆地 | `layer.surfaceAt(180, 390)` 返回 `"sea"` 或 `"land"` |
| 投入一块翻滚的断翼 | `layer.dropFighter({sprite:"fall-ivory", x:180, y:100, vx:24, duration:1.7})` |
| 在地面登记一处母舰坠毁点 | `layer.recordCapital("whale", 210, 340, {width:225, delay:0})` |
| 定位本区雕像或残舰 | `layer.focus("monument")`、`layer.focus("wreck")` |
| 调整地面速度或关闭背景坠机 | `layer.speed = 60`、`layer.ambient = false` |
| 保存与恢复实际坠舰记录 | `const state = layer.saveHistory()`、`layer.restoreHistory(state)` |
| 直接取出透明位图使用 | `assets.sprites["wreck-scythe"]`、`assets.sprites["relic-tide"]` |

`setSector` 的 ID 按航线依次为 `dunes`、`works`、`airfield`、`grass`、`forest`、`reef`、`ocean`、`coast`、`harbor`、`city`、`ice`。航线首尾循环。地面位移和坠落速度使用逻辑像素，时间使用秒，所有传入的屏幕坐标从左上角计量。

默认 480 像素宽、速度为每秒 42 像素，每个地貌约 34 秒。每区布置一处大型雕像和一处旧战场遗骸，沿航线分开出现。环境碎片随机间隔 1.55–3.70 秒，真实击落会另行触发。落地会扬尘并留下碎片，坠海会出现四帧水花，随后碎片沉没。旧战场遗骸是地图布景。实际打下的母舰单独保存舰型和地图坐标，默认最多保留最近 64 处。

`create({onEvent(event){...}})` 可接收 `sector`、`fall`、`impact`、`capital-wreck`。后两者会附带 `sector` 和 `medium`，可用于播放不同的落水、触地音效。
