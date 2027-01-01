# 第三方开源组件、字体、地图与服务合规声明（THIRD-PARTY NOTICES）

本项目「顺路（Shunlu）」自有代码依据仓库根目录 [LICENSE](./LICENSE) 中的 **MIT License** 开源。以下列明本项目所包含或调用的第三方字体、地图数据、AI 服务、演示素材与核心开源软件依赖及其许可声明。

---

## 一、内嵌字体资源（SIL Open Font License 1.1）

本项目前端目录 `web/src/assets/fonts/` 中打包分发了以下三款开源字体的子集文件（用于品牌标识、开屏视觉与官网标题）：

1. **`splash-brush.woff2` — 马善政毛笔楷书（Ma Shan Zheng）**
   - 版权与作者：Copyright 2019 The Ma Shan Zheng Project Authors
   - 开源协议：SIL Open Font License, Version 1.1（OFL-1.1）
   - 来源：Google Fonts（https://fonts.google.com/specimen/Ma+Shan+Zheng）

2. **`splash-tagline.woff2` — 站酷小薇体（ZCOOL XiaoWei）**
   - 版权与作者：Copyright 2018 The ZCOOL XiaoWei Project Authors（站酷网 / 李大卫）
   - 开源协议：SIL Open Font License, Version 1.1（OFL-1.1）
   - 来源：Google Fonts（https://fonts.google.com/specimen/ZCOOL+XiaoWei）

3. **`site-display.woff2` — 思源黑体 Medium（Noto Sans CJK SC）**
   - 版权与作者：Copyright 2014-2021 Adobe（http://www.adobe.com/）
   - 开源协议：SIL Open Font License, Version 1.1（OFL-1.1）
   - 来源：notofonts/noto-cjk（https://github.com/notofonts/noto-cjk）
   - 说明：仅保留官网文案用到的字符，只用于官网标题

### SIL Open Font License, Version 1.1（概要与再分发声明）

上述字体软件均依照 **SIL Open Font License, Version 1.1** 授权使用与再分发：
- 允许免费用于个人及公益/商业项目的嵌入、修改与再分发，但**不得单独出售字体软件本身**；
- 再分发（包括字集子集化文件）须保留原始版权声明及本 OFL 1.1 许可声明；
- 修改后的字体版本不得使用原作者保留字名称，且须继续以 SIL OFL 1.1 协议发布；
- 字体软件按“现状（AS IS）”提供，不附带任何明示或默示担保。
- 完整协议原文见：https://openfontlicense.org/open-font-license-official-text/

---

## 二、地图、地理编码与步行路线服务声明

1. **腾讯位置服务（Tencent Location Service）**
   - 用途：前端无障碍地图渲染（JavaScript API GL），以及服务端逆地址解析、地点联想搜索与步行路线规划（WebService API）。
   - 使用方式：通过开发者自申请的 `TMAP_KEY` / `TMAP_SK` 合规调用，界面保留腾讯地图版权署名，并遵守腾讯位置服务条款（https://lbs.qq.com/）。前端未配置 `TMAP_KEY` 或设备不支持 WebGL 时降级为列表视图。

2. **OpenStreetMap & Nominatim（仅用于服务端逆地址解析降级备用）**
   - 用途：当未配置腾讯位置服务 Key 或主服务不可达时，服务端仅对逆地址解析按每秒不超过 1 次（1 req/s）串行限速降级至 `nominatim.openstreetmap.org`，带自定义 `User-Agent` 并启用内存缓存（不用于地点自动联想搜索）。
   - 数据版权与署名：地图与地理数据归属 **© OpenStreetMap contributors**，依据 **Open Database License（ODbL 1.0）** 使用（https://www.openstreetmap.org/copyright）。
   - 步行路线规划：仅使用腾讯步行导航，不可用时直接降级为带明确警示的直线估算（不使用 OSRM 公共驾车演示服务器）。

---

## 三、AI 模型服务声明

- **阿里云百炼（DashScope）通义千问模型**（`qwen3-vl-plus`、`qwen-plus`）
  - 用途：无障碍路障视觉识别、无关/不当图片内容审核、人脸与车牌隐私框定位、12345/12315 规范反映文本撰写及城市体检总结。
  - 合规说明：API Key 仅保存在服务端环境变量中，不向客户端暴露；调用遵循阿里云百炼平台服务协议。

---

## 四、演示素材声明

- **`web/public/demo-barrier.jpg`**（拍照页「示例图试玩 AI 识别」内置演示图片）：
  - 为本项目生成的合成街景演示图片，画面中的车辆号牌与路人均属虚构合成，不涉及真实自然人肖像权或真实车辆隐私，也不侵犯任何第三方摄影作品版权。

---

## 五、核心开源软件依赖

本项目通过 npm 依赖的主要开源包均采用宽松开源许可证（MIT / ISC / Apache-2.0），包括但不限于：

| 依赖包 | 许可证 | 用途 |
| :--- | :--- | :--- |
| React / React DOM / React Router | MIT | 前端界面与路由 |
| Vite / TypeScript / Tailwind CSS | MIT / Apache-2.0 | 构建工具与样式体系 |
| Lucide React | ISC | 界面矢量图标 |
| qrcode | MIT | 官网与分享海报二维码生成 |
| Capacitor（Core / Android / App / Filesystem / Share）与 `@capacitor-community/text-to-speech` | MIT | Android 原生容器、相册/系统分享与原生语音播报能力 |
| Hono / `@hono/node-server` | MIT | 后端轻量 Web 框架 |
| better-sqlite3 | MIT | 嵌入式 SQLite 数据库驱动 |
| sharp | Apache-2.0 | 服务端图像归一化、EXIF 擦除与马赛克打码 |
| openai（Node SDK） | Apache-2.0 | OpenAI 兼容协议调用阿里云百炼模型 |
