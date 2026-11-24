# 致谢 / Credits

战场里的人族（蓝金）、兽族（红黑）步兵、弓兵、骑兵，以及人族魔法师、兽族飞龙，均为手绘精灵动画（`assets/units/human_*`、`orc_*`，用 `tools/3d/pack_sheets.py` / `pack_grid.py` 打包成图集）。

背景（白天 / 黑夜两张场景图）同为手绘，`assets/bg/`。

盘口城墙、箭塔、倒塌碎块、战场遗留（盾牌、断箭、弹坑、倒下的军旗）、攻城部队（攻城锤、云梯队、投石车、攻城巨兽）、城堡受损三阶段、战报卷轴与胜方徽章同为手绘，`assets/fort/`（用 `tools/fort/pack_fort.py` 打包）。背景图加载前或加载失败时显示的程序背景（`js/fantasy-art.js`）为原创程序绘制。

音乐与音效全部由 Web Audio API 实时合成（`js/music.js`），不使用外部音频文件。

Troops, casters and backgrounds are hand-drawn; music and sound effects are synthesized in the browser.

早期版本曾用 [Quaternius](https://quaternius.com) 的免费 3D 素材（CC0）渲染过备用图集，现已移除。
