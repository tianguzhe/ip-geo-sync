# IP Geo Sync

一个轻量的 Chrome 扩展（Manifest V3）：当公网出口 IP 发生变化时，自动同步浏览器的 **地理位置（Geolocation）** 与 **时区（Timezone）**，同时内置完整的 **WebRTC 防泄漏控制**，支持工具栏国家码角标、国内 IP 策略、快捷键与内置可视化地图。

## 功能特性

- **IP 变化自动同步**：基于事件驱动（切回 Chrome 窗口、页面导航节流、打开弹窗）结合 `cloudflare.com/cdn-cgi/trace`（降级 `api64.ipify.org`）做轻量 IP 比对，仅在出口 IP 真正变化时才查询定位接口；另保留 30 分钟低频兜底检测。
- **多源地理定位与丰富归属信息**：主源 `ipwho.is`，异常或超额时自动降级到 `ipapi.co` / `get.geojs.io`，零额外请求直接解析国家、城市、经纬度、IANA 时区与运营商（ISP）。
- **零竞态、防检测的定位伪造**：通过 `chrome.scripting.registerContentScripts` 在 `document_start` + `MAIN` world 预先接管 `navigator.geolocation` 与 `navigator.permissions.query`（早期调用自动排队不泄漏），支持 `watchPosition` 更新推送、`[native code]` 原型伪装以及暂停时无痕还原。
- **时区自动同步**：根据出口 IP 所在 IANA 时区自动同步 `Intl.DateTimeFormat`、`Date.prototype.getTimezoneOffset`、`Date.prototype.toString` / `toLocale*` 等日期接口（自动处理夏令时 DST），独立开关可随时关闭并完整还原。
- **国内 IP (`CN`) 策略可配置**：支持在「隐私坐标 `(0, 0)`（默认）」「自动暂停 · 使用真实定位与时区」「使用 IP 解析城市坐标」之间即时切换。
- **WebRTC 防泄漏控制**（集成 [webrtc-control](https://github.com/dlinbernard/webrtc-control) 核心能力）：
  - **独立一键开关**：弹窗内独立控制 WebRTC 防泄漏启停，与地理定位开关互不干扰（临时语音/视频会议时可单独关闭）。
  - **浏览器级 IP 处理策略**：通过 `chrome.privacy.network.webRTCIPHandlingPolicy` 支持 `disable_non_proxied_udp`（默认推荐）、`default_public_interface_only`、`default_public_and_private_interfaces` 与 `default` 四种策略，并在被其他扩展接管时自动提示冲突。
  - **页面 API 拦截（`document_start` + `MAIN` world）**：可分别控制拦截 WebRTC 检测（默认开启）、媒体设备枚举（默认关闭）与附加 WebRTC 对象（默认关闭）。
  - **一键泄漏测试**：弹窗设置区及扩展图标右键菜单均内置「测试 WebRTC 泄漏」入口（打开 `browserleaks.com/webrtc`）。
- **工具栏国家码角标 & 快捷键**：右下角实时展示国家/地区代码（如 `US`、`JP`、`HK`、`CN`），暂停时显示 `OFF`；内置 `toggle-geo`、`toggle-timezone`、`toggle-webrtc` 三组快捷键命令，可在弹窗一键跳转 `chrome://extensions/shortcuts` 配置。
- **现代极简 UI**：内嵌 Leaflet + Esri ArcGIS 街道地图，支持 IP 点击复制、刷新成功/失败状态反馈与浅色/深色模式自适应。

## 安装使用

1. 克隆或下载本仓库到本地。
2. 在 Chrome 地址栏打开 `chrome://extensions/`。
3. 开启右上角「开发者模式」。
4. 点击「加载已解压的扩展程序」，选择本项目目录即可。

## 数据源说明

- **轻量 IP 变更检测**：`https://www.cloudflare.com/cdn-cgi/trace`（备用：`https://api64.ipify.org`）
- **IP 地理位置解析**：`https://ipwho.is/`（备用：`https://ipapi.co/json/`、`https://get.geojs.io/v1/ip/geo.json`）
- **地图瓦片**：Esri ArcGIS World Street Map
