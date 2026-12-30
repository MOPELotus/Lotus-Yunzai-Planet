# 来源与许可说明

## 许可证

本仓库代码遵循 `AGPL-3.0` 许可证，详见 [LICENSE](./LICENSE)。

## 上游参考与采用范围

- **上游仓库**：[Petitopia/Planet-Plugin](https://github.com/Petitopia/Planet-Plugin/tree/57cc3c345f3f3b0296ebd9cbd9870e0113ab79d1)（`main` 分支固定提交 `57cc3c345f3f3b0296ebd9cbd9870e0113ab79d1`）
- 参考上游 `dist/apps` 与 `dist/lib` 中的实际查询及社区实现，重新适配为本地 `catalog` 与 `community` 模块
- 上游 `resources/data-full` 原始数据整理并内置为本地 `assets/data`
- 上游 `starseaData.js` 中的 `REGIONS` 数据提取为本地 `assets/data/starsea-regions.json`
- 上游 `resources/img` 及 manifest 对应整合为本地 `assets/images` 与 `assets/image-manifest.json`
- 3 张星海区域地图单独下载自 `https://xinggu.i7f.cn/media/catalog-png/starsea/map/` 并存放于 `assets/maps`（不冒称来自上游资源目录）

说明：文档中提及的 `dist/` 与 `resources/` 均为上游仓库路径，本仓本地不存在这两个目录。

- **不采用内容**：
  - 不搬运 Mock 数据及未验证的占位接口。
  - 不合并旧小库数据。
  - 当上游 README 描述落后于代码时，以实际固定提交的代码与验证结果为准。

## 独立实现与宿主复用

- **官方战绩与资料**：按官方国服（`hyg_cn` / `prod_gf_cn`）H5 实际协议独立实现（`record-api.ts`、`record-card.ts`、`record-commands.ts`）。
- **名片模板**：直接复用宿主 `genshin/panel/personal-record-card.ts`，不在本仓复制独立模板。
- **签到与账号体系**：统一游戏/社区签到、注册、排期、重试及 cookie 登录均由宿主处理，本仓不自带签到功能。

## 第三方数据与素材声明

- 本模块保留星光小站（`https://xbgd.sanha2333.cn/api`）、杏鲍菇手册、谷地工坊等原始来源链接。
- 静态数据与内置图片不代表本仓作者原创或获得额外独立授权，原素材的权利归属不因本仓库的代码许可证而发生改变。
- 官方公告、热帖、攻略及公测兑换码信息均来自米游社真实论坛接口与官方公告（[79270201](https://www.miyoushe.com/planet/article/79270201)、[79269582](https://www.miyoushe.com/planet/article/79269582)）。

## 增量跟踪约定

- 后续按上述 `main` 来源进行增量跟踪。
- [SOURCES.json](./SOURCES.json) 按功能模块分别记录实际采用范围与对应 hash，不以整仓 SHA 宣称未采用功能也已同步。

- 谷地子模块：参考 Petitopia/Planet-Plugin@9ac4373c2dca506ba78c05c3f79901ec55b83176 增加 `#星布` 前缀兼容，并从官方B站公测PV https://www.bilibili.com/video/BV15Pkvz1Ejj (owner.mid=3546622923377024) 视频描述核实补充公测兑换码 MWDX1204


该功能参考了 `Petitopia/Planet-Plugin`（固定提交 `cda81dc4228a7848a1d608412e0d83d26e552e18`）中 `dist/apps/shop.js` 的分组去重与仅首图分页语义，在本地通过 `shop-page.ts`、`community.ts`、`catalog-card.ts` 独立适配实现，并保留 AGPL-3.0 许可协议。


- 菜价：新增/调整「菜价 图片 [页码]」，按价格降序排列、每页 30 条，仅发送指定页单张图片并复用现有 Skia 卡片渲染。
- 商店：「商店 发布 商品1 商品2」支持空格分割与保序去重后逐项提交，单独回报每项成败且失败不阻断后续；检测到档案变更或流程中止时立即停止，严禁自动重试写入。
- 组队：「组队 加入」放宽校验，仅需已登录谷地角色即可加入，不再强制要求星空码。
- 说明：以上适配基于插件现有社区数据源与本地逻辑，非官方开放 API 功能。


Petitopia/Planet-Plugin 固定提交 94736935737287bd57da6a95bdc0384f1360a9f0 增量；适用范围：Lotus-Yunzai 菜价查询分页与多作物解析、商店「&商店 小栖地相关」筛选（未新增独立小栖地资料页，上游 getHabitats 仅声明未接命令）。

### 星布谷地抽取记录相关来源说明

#### 已采用的官方结构与公开数据

- **官方公示页面**：`https://planet.mihoyo.com/news?gacha=1`
- **官网前端脚本**：`https://planet.mihoyo.com/_nuxt/3384fda.js`（SHA-256: `e317ac1c72ed39b7e7a0cd89b488f064dbf2e2fd00de21b8edce10b4d2a39dad`），其中公开引用了活动配置接口 `GET https://prod-gacha-public-cn-outer.hygxbgd.com/api/v1/gacha/public/activities?region=cn&lang=sc`。
- **官方公开活动数据**：于 `2026-12-06` 公开读取上述接口响应（SHA-256: `cf9d8c4ba00b173c10e6327ca265a7e0eb9bc53362c4049ea52511c3a6d67657`，返回 `code: 0`，包含 6 个活动共 84 个奖品），用于获取官方公示的物品名称、槽位（`slot`/`ind`）、品质（`rank`）、概率与说明。
- **游戏客户端协议与配置**：基于国服客户端 `CNRELWin1.0.0`（1.0.0）核实活动到 `historyPool` 的映射关系及抽取记录协议结构。

#### 在线只读验证说明

- 正式 Bun/TS 完整模块已于 `2026-12-06` 完成在线只读验证，成功读取当前 6 个卡池共 34 条记录（名称、品质、槽位与数量逐条匹配），读后即断开会话且未刷新源凭据。

- **已正式部署**：当前代码已部署至生产环境，支持 Bun/TS 独立登录读取本人国服六池抽卡记录，查询本地历史记录无需联网。

#### 仅作参考对照的外部项目

- `https://github.com/Colerar/Ec2b`：仅在本地研究阶段用于固定协议数值对照，不作为运行时依赖，也未复制其实现代码进入本仓库。

#### 知识产权与数据边界声明

- 星布谷地相关游戏资产、文案及协议结构的知识产权均归米哈游所有。
- 本次新增的抽取记录协议代码为独立实现，未包含任何个人 Cookie、SToken、设备 ID、个人抓包数据或原始客户端文件，仅保留与个人无关的固定协议数值。


### Petitopia/Planet-Plugin（寄售/求购与第三方兑换码来源适配）

- **上游仓库**：`Petitopia/Planet-Plugin`（`main` 分支，提交 `e81dc0e70d8042838cb5fa6e02df979ac0339cd7`）
- **许可证**：AGPL-3.0
- **参考文件**：`dist/apps/trade.js`、`dist/lib/sources/adapters/holyfox.js`、`dist/lib/sources/manager.js`、`dist/model/catalog.js`
- **适配说明**：基于上述文件的逻辑与数据结构为 Lotus-Yunzai-Planet 进行 TypeScript 适配实现，非整仓移植；其中兑换码第三方接口 `https://petiti-planet.holyfox.net/api/codes` 仅作只读拉取（不携带 Cookie 或用户凭据），不冒称官方验证。

### 参考来源

本功能参考了 Petitopia/Planet-Plugin（main 分支固定 SHA `e8d44a7d26199062a8c278f36c5a222345781bac`，AGPL-3.0）中的 `dist/apps/news.js`，采用默认三条与启订后新资讯行为，Lotus-Yunzai 按机器人和群独立持久化基线与去重，不整仓移植。


### QQBot 独立身份适配

宿主身份能力接入、独立档案及业务存储、解绑取消和抽取记录确认流程为 Lotus-Yunzai 本地 TypeScript 实现，沿用以上已注明的业务来源与许可，未新增第三方代码移植。QQBot 范围以模拟接口和物理 GPU 卡片验证为准，真实登录未验收；群提醒通过宿主的协议目标与明确权限接入，不复用数字 QQ 群标识或管理员身份。

### 菜谱与格连商店

采用 [Petitopia/Planet-Plugin](https://github.com/Petitopia/Planet-Plugin/commit/81609a300a4ab5a02274c84df692c6ce3d7c19b0) 的菜谱数据、Gameta 料理图片与商店分组规则。固定版本 `81609a300a4ab5a02274c84df692c6ce3d7c19b0` 中的 162 条料理含两条同配方的谷物粥，按名称合并并保留原有 8 道未列出的料理。161 张图片来自上游 `resources/img/gameta-recipe-*.webp`，按内容摘要保存在本地。商店使用本地图片索引与 Skia 卡片。原许可及第三方素材权属说明继续适用。

相关商店、菜价与提醒读取逻辑按需范围适配自上游 Petitopia/Planet-Plugin（提交 8f14792282084f347cbdacc7a4b8eaef0e831599，许可证 AGPL-3.0），本次采用商店服务端关键字搜索、游标翻页（默认50页、搜索200页）、菜价每种作物按价格排序去重前10个星空码以及提醒复用完整游标读取，因本地角色昵称本来就是已验证游戏角色名而无需采用QQ昵称回退；本仓库仅进行范围适配并保留历史采用点，保持原有许可证与素材来源不变，并非整仓同步。


本轮改动参考 Petitopia/Planet-Plugin（18fe0c4c44ff6a6bb4d255529ca5316996b7ff3e）的分页读取实现，仅用于修复 Lotus-Yunzai 谷地子仓既有寄售/求购查询漏读后页数据的问题（limit=100、search 与 nextCursor 分页，最多 400 页且在 cursor 缺失或重复时抛错），保留原有 tradePage 分组渲染、身份与写入确认边界，不照搬上游发布图片流程、不新增上游未提供的接口或域名，也不实际发布交易，沿用模块既有许可。

本模块基于官方“好星友市集”页面（[https://act.mihoyo.com/planet/event/e20261204market-r3pqf8/index.html](https://act.mihoyo.com/planet/event/e20261204market-r3pqf8/index.html)）及官方登录 SDK（[https://webstatic.mihoyo.com/dora/biz/mihoyo-event-login/v2/main.js](https://webstatic.mihoyo.com/dora/biz/mihoyo-event-login/v2/main.js)）的公开协议独立实现，未复制第三方代码、未新增素材，也不包含私有签名或加密研究。接口基址为 [https://api-takumi.mihoyo.com/event/hyg_wet_market](https://api-takumi.mihoyo.com/event/hyg_wet_market)，涵盖 `GET /shop/home`、`/market/my_posts`、`/market/list`（无后端分页参数）及 `POST /market/publish`、`/goods/publish`；登录校验调用官方 SDK 声明的 POST [https://api-takumi.mihoyo.com/common/badge/v1/login/account](https://api-takumi.mihoyo.com/common/badge/v1/login/account)。官方内容权利归米哈游所有，公开可读脚本不等同于官方开放 API 授权，本仓独立实现沿用 AGPL-3.0 协议。

来源脚本记录涵盖初始页面脚本 `index_6d7099fe8c1de6a2d385.js`（SHA256: `33cc4659746c5362958d9031e3cffe08da642421b0b3297971fab6b2818b515d`）、当前同目录页面脚本 `index_33afcdc52b1b544f2a55.js`（SHA256: `35ce48d15571adff9e67d8e54e42b4a378cf74acb1c603a3aa7befc5278511c3`）、样式脚本 `styles_fc4233d570c433210431.js`（SHA256: `fe1afd2529633f74ea3aa605c1c577d259fbe75e0fca4237f8e58cfed7fe0c1a`）以及官方 SDK `main.js`（SHA256: `1314363475b4c50b240d8822fb306dc66da165372fd48cd022d0f7f579a20975`），完整哈希校验清单亦记录于仓库 `SOURCES.json` 中。

真实账号登录与业务写入尚未验收。


参考 [kissnavel/genshin](https://github.com/kissnavel/genshin/commit/21a9479421712500f07c5d4b2a05c395cb4df674)（SHA `21a9479421712500f07c5d4b2a05c395cb4df674`，仓库未见 `LICENSE` 文件且 `package.json` 无 `license` 字段，许可未明确）的公开可用兑换码查询行为，经独立实现完成命令前缀解析修复及地区与游戏别名分流，未复制其代码。星布谷地国际服暂未接通公开兑换码来源，不返回国服兑换码。

参考 Petitopia/Planet-Plugin（固定提交 e550973aa03179b793212f7151c18f64de1bcdcf，涵盖上游合并 20/21/22），保留 AGPL-3.0 协议。本仓库以独立 Bun/TS 实现适配现有图鉴列表与搜索的单页选择及手动页码输入，将查询范围扩展至既有物品、生物、花卉、菜谱、作物与友邻（保留标签/分类查询），并在花卉种名或花种查询中复用既有杂交亲本/结果资料；未同步全仓，亦未引入上游 HTML、Mock 数据或新增素材。

沿用第三方匿名公开GET接口 https://petiti-planet.holyfox.net/api/codes；已核实expires_at包含2027-01-03 10:00（无时区按Asia/Shanghai处理）与空串。本次严格校验日历日期/时间/时区及expires_at/server字段类型，拒绝错误日期归一化及非字符串误作缺失，保留未知截止且不继承别码期限；暂无稳定官方前瞻源，国际公开源未接通。
