# IP Geo Sync

一个轻量的 Chrome 扩展（Manifest V3）：当公网出口 IP 发生变化时，自动查询新的地理位置并同步覆写浏览器的 `navigator.geolocation` 定位信息，支持工具栏国家码角标、一键暂停伪造与内置可视化地图。

## 功能特性

- **IP 变化自动同步**：基于事件驱动（切回 Chrome 窗口、页面导航节流、打开弹窗）结合 `cloudflare.com/cdn-cgi/trace`（降级 `api64.ipify.org`）做轻量 IP 比对，仅在出口 IP 真正变化时才查询定位接口；另保留 30 分钟低频兜底检测。
- **多源地理定位兜底**：主源 `ipwho.is`，异常或超额时自动降级到 `ipapi.co` / `get.geojs.io`。
- **完整可逆的定位伪造**：覆写 `navigator.geolocation.getCurrentPosition`、`watchPosition`（支持坐标更新自动推送）、`clearWatch` 与 `navigator.permissions.query`，并在暂停时自动恢复页面原生定位接口。
- **工具栏国家码角标**：通过 `chrome.action.setBadgeText` 在扩展图标右下角实时展示当前国家/地区代码（如 `US`、`JP`、`HK`、`CN`），暂停时显示 `OFF`。
- **一键暂停 / 恢复**：弹窗顶部内置开关，临时使用外卖、打车或本地地图服务时一键切回真实定位。
- **现代极简 UI**：内嵌 Leaflet + Esri ArcGIS 街道地图（移除多余 `sandbox` 与 `iframe`），支持 IP 点击一键复制、浅色/深色模式自适应，配备全新多尺寸矢量图标。

## 安装使用

1. 克隆或下载本仓库到本地。
2. 在 Chrome 地址栏打开 `chrome://extensions/`。
3. 开启右上角「开发者模式」。
4. 点击「加载已解压的扩展程序」，选择本项目目录即可。

## 数据源说明

- **轻量 IP 变更检测**：`https://www.cloudflare.com/cdn-cgi/trace`（备用：`https://api64.ipify.org`）
- **IP 地理位置解析**：`https://ipwho.is/`（备用：`https://ipapi.co/json/`、`https://get.geojs.io/v1/ip/geo.json`）
- **地图瓦片**：Esri ArcGIS World Street Map
