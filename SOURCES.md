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


该功能参考了 `Petitopia/Planet-Plugin`（固定提交 `cda81dc4228a7848a1d608412e0d83d26e552e18`）中 `dist/apps/shop.js` 的分组去重与仅首图分页语义，在本地通过 `shop-page.ts`、`community.ts`、`catalog-card.ts` 独立适配实现，并保留 AGPL-3.0 许可协议。当前仅适配上述商店浏览与分页逻辑，未引入该上游源的批量发布、按钮取消权限及旧 Redis 设备迁移等功能。
