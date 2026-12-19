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

## 检测与地图加载

- IPv6 使用规范化后的完整地址比对。同一 `/48` 下的地址变化会重新触发定位，等价的地址写法、单独的 Cloudflare 机房变化不会触发。临时 IPv6 地址频繁轮换时，查询次数可能增加。
- 公网 IP 探测和地理定位各自按顺序尝试可用接口。每个接口连续失败后依次等待 15 秒、30 秒、5 分钟、10 分钟、20 分钟、30 分钟，此后上限保持 30 分钟。冷却期内手动刷新也会跳过该接口。到期后在下次需要时试一次，成功即恢复。失败状态保存在浏览器会话中。
- 弹窗默认收起地图。有坐标时点击「查看地图」才加载本地 Leaflet 和 Esri 瓦片。瓦片请求会让 Esri 看到网络出口 IP 及地图显示区域。收起后停止更新地图。

## 开发和发布

扩展可直接加载，无需安装 Node.js。后台使用 Manifest V3 模块，入口 `background.js` 注册事件，`background/` 中的模块分别负责接口请求、定位同步、页面注入、WebRTC、角标与设置。

在 macOS 或 Linux 下使用 Node.js 24、npm、zip 和 unzip 运行以下命令。

```sh
npm ci
npm test
npx playwright install chromium --no-shell
npm run test:e2e
```

端到端测试先生成 ZIP，再用独立临时配置在 Chromium 中加载解压后的扩展。测试使用固定的 IP、定位和地图响应，不依赖外部服务在线。Linux 缺少浏览器运行库时可用 `npx playwright install --with-deps chromium --no-shell` 安装。

单独运行 `npm run package` 生成 `dist/IP-Geo-Sync-<版本号>.zip`，版本号读取自 manifest。GitHub Actions 在推送、拉取请求或手动触发时运行两类测试，成功后上传 ZIP 到工作流的 Artifacts。下载归档后取出其中的扩展 ZIP 即可。普通推送只测试和打包。推送与 manifest 版本一致的 Git 标签（如版本 2.3 对应 `v2.3`）后，测试通过会自动创建 GitHub Release 并附上安装包。已有 Release 不会被覆盖。工作流不会提交到应用商店。
