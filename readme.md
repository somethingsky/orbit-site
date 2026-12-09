# 太空3D实验室

以地心为原点的交互式观测台。可以查看地球和月球特写、地月全景，以及国际空间站、中国空间站、GPS 和气象卫星的航迹。

## 本地运行

在仓库目录启动静态服务：

```powershell
python -m http.server 8766 --bind 127.0.0.1
```

打开 [本地预览](http://127.0.0.1:8766/)。页面使用 ES 模块和 WebGL 2。

## 观测与回放

- 拖动旋转，滚轮或双指缩放。用「地月全景」同时查看地球和月球，或从右侧目录选择卫星。HUD 显示地月中心距、月相照明、日地距离和焦平面比例尺。
- 打开「回放」后拖动时间轴，或输入 UTC 日期与时间。跳转后停在所选时间，点击播放可用 600× 等倍率回看。回放推进到当前时刻时恢复实时观测。
- 卫星遥测显示 NORAD 编号、地表高度、速度、周期、星下点、数据来源和根数历元。历史回放用当时或更早的根数经 SGP4 重建位置。普通历史档案的低轨回放使用最近三天的根数，中轨与同步轨道使用最近七天。周度 CelesTrak 档案最多推算十天，以覆盖七天的采集间隔和上游历元延迟。缺少可用根数的时段会隐藏对应目标。
- 太阳、行星、地月和卫星坐标统一使用 1 场景单位 = 1,000 km。背景行星和地月自转、公转均按所选时间计算。目标标记采用固定屏幕尺寸。[Astronomy Engine](https://github.com/cosinekitty/astronomy) · [NASA JPL 行星参数](https://ssd.jpl.nasa.gov/planets/phys_par.html)

## 数据与来源

随站文件 `data/satellite-history.json` 保存了 29 个目标的 7,061 条不同历元的公开轨道根数。历史数据通过 IAU CPS SatChecker 获取，原始 GP 数据来自 USSPACECOM / Space-Track 与 CelesTrak。文件转换成紧凑的 OMM 字段记录，并按 NORAD 编号和历元去重。[IAU CPS SatChecker](https://satchecker.readthedocs.io/en/latest/tools_data_access.html) · [USSPACECOM / Space-Track 数据说明](https://www.space-track.org/documentation) · [CelesTrak GP 接口](https://celestrak.org/NORAD/documentation/gp-data-formats.php) · [satellite.js](https://github.com/shashwatak/satellite-js)

VPS 每周采集一次 CelesTrak 轨道根数。网页读取同源档案并按观测时刻推算位置。静态预览可回放随站档案。[CelesTrak 使用说明](https://celestrak.org/usage-policy.php)

## 贴图与大气层

地球继续使用原项目的昼面、夜面和云图。大气着色按视线在大气内穿过的距离和受光情况计算，保留明亮的蓝色地球边缘、柔和外晕及日落暖色。星图、仙女座贴图和流星表现来自原「轨道实验室」的视觉方案。[轨道实验室](https://orbital-lab-earth-moon.boomingcandy8.chatgpt.site/) · [NASA 深空星图](https://svs.gsfc.nasa.gov/4851/) · [NASA 仙女座星系](https://science.nasa.gov/photojournal/andromeda-galaxy/)
