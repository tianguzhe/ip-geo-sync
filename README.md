# IP Geo Sync

一个轻量的 Chrome 扩展（Manifest V3）：当公网出口 IP 发生变化时，自动查询新的地理位置并同步覆写浏览器的 `navigator.geolocation` 定位信息，同时在弹窗中以地图可视化当前 IP 与坐标。

## 功能特性

- **IP 变化自动同步**：基于事件驱动（切回浏览器窗口、页面导航节流、打开弹窗）结合 `cloudflare.com/cdn-cgi/trace`（降级 `api64.ipify.org`）进行轻量 IP 比对，仅在出口 IP 真正变化时才调用定位接口，兼顾实时性与低开销；另保留 30 分钟低频兜底检测。
- **浏览器定位自动覆写**：通过 `chrome.scripting.executeScript`（`MAIN` world）将最新坐标注入所有 `http/https` 标签页，覆写 `navigator.geolocation.getCurrentPosition` 与 `watchPosition`。
- **中国大陆隐私保护**：当识别到出口 IP 属于中国大陆（`CN`）时，自动回退至隐私保护坐标（`0, 0`）。
- **可视化地图与现代 UI**：
  - 使用 Leaflet + Esri ArcGIS World Street Map 展示当前位置。
  - 支持展示当前出口 IP（点击一键复制）、国家、经纬度与更新时间。
  - 自动适配浅色 / 深色模式（`prefers-color-scheme`）。

## 安装使用

1. 克隆或下载本仓库到本地。
2. 在 Chrome 地址栏打开 `chrome://extensions/`。
3. 开启右上角「开发者模式」。
4. 点击「加载已解压的扩展程序」，选择本项目目录即可。

## 数据源说明

- **轻量 IP 变更检测**：`https://www.cloudflare.com/cdn-cgi/trace`（备用：`https://api64.ipify.org`）
- **IP 地理位置解析**：`https://ipwho.is/`
- **地图瓦片**：Esri ArcGIS World Street Map
