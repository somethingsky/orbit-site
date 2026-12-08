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
- 卫星遥测显示 NORAD 编号、地表高度、速度、周期、星下点、数据来源和根数历元。历史回放用当时或更早的根数经 SGP4 重建位置。低轨目标允许向后查找最近三天的根数，中轨与同步轨道允许七天。缺少有效根数的时段会隐藏对应目标。
- 太阳、行星、地月和卫星坐标统一使用 1 场景单位 = 1,000 km。背景行星和地月自转、公转均按所选时间计算。目标标记采用固定屏幕尺寸。[Astronomy Engine](https://github.com/cosinekitty/astronomy) · [NASA JPL 行星参数](https://ssd.jpl.nasa.gov/planets/phys_par.html)

## 数据与来源

随站文件 `data/satellite-history.json` 保存了 29 个目标的 7,061 条不同历元的公开轨道根数。历史数据通过 IAU CPS SatChecker 获取，原始 GP 数据来自 USSPACECOM / Space-Track 与 CelesTrak。文件转换成紧凑的 OMM 字段记录，并按 NORAD 编号和历元去重。[IAU CPS SatChecker](https://satchecker.readthedocs.io/en/latest/tools_data_access.html) · [USSPACECOM / Space-Track 数据说明](https://www.space-track.org/documentation) · [CelesTrak GP 接口](https://celestrak.org/NORAD/documentation/gp-data-formats.php) · [satellite.js](https://github.com/shashwatak/satellite-js)

网页通过同源的 `data/satellite-history.json` 读取档案。VPS 定时更新后，实时观测优先使用其近期轨道根数。静态预览也能回放随站历史，并用 CelesTrak 接口或浏览器缓存补充当前数据。[CelesTrak 使用说明](https://celestrak.org/usage-policy.php)

## VPS 上的定时抓取

用 Python 3 标准库抓取三个 CelesTrak CSV 分组，归档这 29 个目标的公开 OMM 根数。采集器按历元去重，保留最近 98 天供网页滚动回放近 90 天，并用原子替换发布 JSON。上游失败时保留此前有效数据。systemd 每六小时执行一次，日志包含各分组结果。

1. 把仓库置于 `/opt/orbit-site`，让采集账户可读。创建系统账户 `orbit-data`，复制 `ops/` 下的 service 和 timer 到 `/etc/systemd/system/`。
2. 执行 `systemctl daemon-reload`，用 `systemctl start orbit-satellite-data.service` 首次收集，然后执行 `systemctl enable --now orbit-satellite-data.timer`。
3. 用 `journalctl -u orbit-satellite-data.service -n 30` 核对抓取结果。确认 `/var/lib/orbit-satellite-data/satellite-history.json` 已生成，再把这个文件映射到站点同源地址 `/data/satellite-history.json`。

Nginx 可在对应 HTTPS 站点的 `server` 块内添加：

```nginx
location = /data/satellite-history.json {
    alias /var/lib/orbit-satellite-data/satellite-history.json;
    default_type application/json;
    add_header Cache-Control "public, max-age=300";
}
```

如果需要重建历史种子，可在仓库目录运行 `python3 ops/collect_satellites.py --backfill --output data/satellite-history.json`。定时器的常规运行只抓取最新根数。

## 贴图与大气层

地球继续使用原项目的昼面、夜面和云图。大气着色按视线在大气内穿过的距离和受光情况计算，保留明亮的蓝色地球边缘、柔和外晕及日落暖色。星图、仙女座贴图和流星表现来自原「轨道实验室」的视觉方案。[轨道实验室](https://orbital-lab-earth-moon.boomingcandy8.chatgpt.site/) · [NASA 深空星图](https://svs.gsfc.nasa.gov/4851/) · [NASA 仙女座星系](https://science.nasa.gov/photojournal/andromeda-galaxy/)
