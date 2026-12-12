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
- 「精彩时刻」从本地档案和星历推算天宫过境、国际空间站进出地影、近地点与满月，点击即可观看。过境按星下点与城市中心的近似距离筛选，地影采用圆柱近似。可选片段随数据覆盖变化。
- 卫星位置、高度、速度和星下点按 SGP4 推算。历史回放只选用观测时刻及之前的根数。普通历史档案的低轨回放使用最近三天的根数，中轨与同步轨道使用最近七天。周度 CelesTrak 档案最多推算十天，以覆盖七天的采集间隔和上游历元延迟。距历元越久，尤其经过变轨后，推算与实际位置的偏差可能越大。缺少可用根数时隐藏目标，保留选择，进入可用区间后继续跟踪。
- 太阳、行星、地月和卫星坐标统一使用 1 场景单位 = 1,000 km。背景行星和地月自转、公转均按所选时间计算。目标标记采用固定屏幕尺寸。[Astronomy Engine](https://github.com/cosinekitty/astronomy) · [NASA JPL 行星参数](https://ssd.jpl.nasa.gov/planets/phys_par.html)

## 数据与来源

随站文件 `data/satellite-history.json` 保存了 29 个目标的 7,061 条不同历元的公开轨道根数。历史数据通过 IAU CPS SatChecker 获取，原始 GP 数据来自 USSPACECOM / Space-Track 与 CelesTrak。文件转换成紧凑的 OMM 字段记录，并按 NORAD 编号和历元去重。[IAU CPS SatChecker](https://satchecker.readthedocs.io/en/latest/tools_data_access.html) · [USSPACECOM / Space-Track 数据说明](https://www.space-track.org/documentation) · [CelesTrak GP 接口](https://celestrak.org/NORAD/documentation/gp-data-formats.php) · [satellite.js](https://github.com/shashwatak/satellite-js)

VPS 每周采集一次 CelesTrak 轨道根数。三个分组独立处理，某组失败时保留其历史记录，继续采集后续分组。网页读取同源档案并按观测时刻推算位置。静态预览可回放随站档案。[CelesTrak 使用说明](https://celestrak.org/usage-policy.php)

## 轨道镜头

选中目标后可在轨道、伴飞、舷窗和地表之间切换。选中轨迹的实线表示过去，虚线表示未来，暗段处于地影中。地表镜头会绘出随地球自转的星下点轨迹。普通卫星采用标记，两座空间站近距离显示按公开尺度制作的简化模型。舱体细节、姿态和太阳翼转角为示意。[国际空间站尺寸](https://www.nasa.gov/international-space-station/space-station-facts-and-figures/) · [问天实验舱太阳翼](https://www.cmse.gov.cn/fxrw/wtfx/mtjj/202207/t20220728_50417.html)

## 隐藏实验

在观测台依次按 2075、连续点击徽标五次或长按「地球」三秒，进入「启航计划」。启动后可确认点火，探索电梯、深空环站、木星、太阳与百年航行。按 Esc 或「退出模拟」回到观测台。科幻场景的天体间距、航线、时间和仪表均为艺术演绎，不写入历史数据。声音默认关闭，开启后使用 Web Audio 合成音效。有本机普通话语音包时还可听到中文播报。

## 贴图与大气层

地球沿用原项目的昼面、夜面和云图。着色器模拟大气散射、极光、云层漂移与投影、海面高光和夜间灯光。月面依据明暗近似凹凸细节，并加入地球反照光。星空曝光随太阳位置及遮挡变化。极光和云层为视觉效果。星图、仙女座贴图和流星表现来自原「轨道实验室」的视觉方案。[轨道实验室](https://orbital-lab-earth-moon.boomingcandy8.chatgpt.site/) · [NASA 深空星图](https://svs.gsfc.nasa.gov/4851/) · [NASA 仙女座星系](https://science.nasa.gov/photojournal/andromeda-galaxy/)

## 离线测试

使用 Node.js 24 和 Python 3.12 或更高版本，测试采用随站历史档案与模拟响应。

```powershell
node --test tests/observations.mjs tests/exodus.mjs
python -B -m unittest discover -s tests -v
```
