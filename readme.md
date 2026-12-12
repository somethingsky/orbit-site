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
- 按 H 隐藏或恢复界面，按 F 切换全屏。在「图层」启动电影镜头，拖动即可接管。右上角书签可以在本机保存至多 12 个视角，或复制带有观测时间、镜头、目标和图层的链接。链接中的历史时刻受滚动档案限制。
- 点击时间旁的时区可在 UTC 和北京时间之间切换。「回放」支持输入日期、90 天、7 天、24 小时和单圈刻度。选中卫星后可前后跳一圈，并查看可用区间、根数切换和数据缺口。回放追上当前时刻时恢复实时观测。
- 「精彩时刻」优先列出原速近景。白天可从舷窗看海岸，夜间可伴飞看城市灯光。根据相机视线与球形地球的交点、太阳方向和当时的轨道根数搜索附近地标，提前 15 秒开始播放。地表图和夜灯图是静态合成影像。
- 还可选择天宫过境、国际空间站进出地影、近地点与满月。过境按星下点与城市中心的近似距离筛选，地影采用圆柱近似。可选片段随数据覆盖变化。
- 卫星位置、高度、速度和星下点按 SGP4 推算。历史回放只选用观测时刻及之前的根数。普通历史档案的低轨回放使用最近三天的根数，中轨与同步轨道使用最近七天。周度 CelesTrak 档案最多推算十天，以覆盖七天的采集间隔和上游历元延迟。距历元越久，尤其经过变轨后，推算与实际位置的偏差可能越大。缺少可用根数时隐藏目标，保留选择，进入可用区间后继续跟踪。
- 太阳、行星、地月和卫星坐标统一使用 1 场景单位 = 1,000 km。背景行星和地月自转、公转均按所选时间计算。目标标记采用固定屏幕尺寸。[Astronomy Engine](https://github.com/cosinekitty/astronomy) · [NASA JPL 行星参数](https://ssd.jpl.nasa.gov/planets/phys_par.html)

## 数据与来源

随站文件 `data/satellite-history.json` 保存了 29 个目标的 7,061 条不同历元的公开轨道根数。历史数据通过 IAU CPS SatChecker 获取，原始 GP 数据来自 USSPACECOM / Space-Track 与 CelesTrak。文件转换成紧凑的 OMM 字段记录，并按 NORAD 编号和历元去重。[IAU CPS SatChecker](https://satchecker.readthedocs.io/en/latest/tools_data_access.html) · [USSPACECOM / Space-Track 数据说明](https://www.space-track.org/documentation) · [CelesTrak GP 接口](https://celestrak.org/NORAD/documentation/gp-data-formats.php) · [satellite.js](https://github.com/shashwatak/satellite-js)

VPS 每周采集一次 CelesTrak 轨道根数。三个分组独立处理，某组失败时保留其历史记录，继续采集后续分组。网页读取同源档案并按观测时刻推算位置。静态预览可回放随站档案。[CelesTrak 使用说明](https://celestrak.org/usage-policy.php)

## 轨道镜头

选中目标后可在轨道、伴飞、舷窗和地表之间切换。选中轨迹的实线表示过去，虚线表示未来，暗段处于地影中。地表镜头会绘出随地球自转的星下点轨迹。普通卫星采用标记，两座空间站近距离显示按公开尺度制作的简化模型。舱体细节、姿态和太阳翼转角为示意。[国际空间站尺寸](https://www.nasa.gov/international-space-station/space-station-facts-and-figures/) · [问天实验舱太阳翼](https://www.cmse.gov.cn/fxrw/wtfx/mtjj/202207/t20220728_50417.html)

## 隐藏实验

依次按 `2044` 或 `2075`、连续点击徽标五次或长按「地球」三秒，进入「启航计划」。先看 2044 年的太空电梯和 2058 年的月球危机。在提示处确认点火，经过应急点火和 2065 年的离轨加速后，可按年份选章。手动选择或拖动会暂停自动巡航。按 Esc 或「退出模拟」恢复观测台的原镜头和时钟。

《流浪地球 2》是前传，主线从 2044 年延伸到 2058 年。2075 年是第一部的木星危机。彩蛋用独立的科幻时间线演绎离日航行，早期背景与预警年份参考[浙江大学的导演交流记录](https://www.zju.edu.cn/2023/0310/c74980a2726776/pagem.htm)和[中科院物理所对影片设定的梳理](https://m.thepaper.cn/newsDetail_forward_21693886)。深空环站、航线、距离节点、发动机动画与百年航行由本站设计，不代表官方剧情、空间天气预报或真实轨道数据。

发动机尾焰朝向太阳，离轨航线背离太阳。2078 年镜头从地球前方回望，预警仅改变远处光点的亮度与光晕。太阳视直径由太阳半径和距日示意值计算，极小的光源另加可见的光晕。

点击「启动模拟」时，第一部《流浪地球》的片尾原声《开启新征程》（阿鲲）会淡入并循环播放。启动前可关闭「原声」，航行中可随时暂停或继续。切换年份不会重播，退出模拟会停止播放。音频文件未包含在仓库中，缺少音频时模拟仍可正常运行。「音效」独立控制引擎声和本机普通话播报，默认关闭。

## 贴图与大气层

普通视角沿用原项目的昼面、夜面和云图。伴飞与舷窗接近地球时，浏览器只向本站请求视野内的细节分块。暂停、原速和 60× 回放都能加载近景。600× 及以上会切回基础贴图，避免快速越过大片区域时持续下载。分块失败时保留底图，离开镜头后释放分块缓存。

- 地表与夜灯分别采用 NASA Earth Observatory [Blue Marble Next Generation 2004 年 7 月地形版](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/) 和 [Black Marble 2016 灰度版](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/)。两套 500 米级拼图分别缩采样至 43,200 × 21,600，赤道处约 0.93 公里/像素。日夜共用 48 × 24 个分块，海面颜色和灯光强度由着色器调整。
- 云量纹理来自 [Solar System Scope](https://www.solarsystemscope.com/textures/) 的 8K Earth Clouds（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)），转为灰度 WebP 分块。云层漂移、局部纹理与投影均为视觉模拟。分块过程见 [ops/pack-earth.cjs](ops/pack-earth.cjs)。运行网页无需重新打包。

着色器模拟大气散射、极光、云层漂移与投影、海面高光和夜间灯光。月面依据明暗近似凹凸细节，并加入地球反照光。星空曝光随太阳位置及遮挡变化。极光和云层为视觉效果。星图、仙女座贴图和流星表现来自原「轨道实验室」的视觉方案。[轨道实验室](https://orbital-lab-earth-moon.boomingcandy8.chatgpt.site/) · [NASA 深空星图](https://svs.gsfc.nasa.gov/4851/) · [NASA 仙女座星系](https://science.nasa.gov/photojournal/andromeda-galaxy/)

## 离线测试

使用 Node.js 24 和 Python 3.12 或更高版本，测试采用随站历史档案与模拟响应。

```powershell
node --test tests/*.mjs
python -B -m unittest discover -s tests -v
```
