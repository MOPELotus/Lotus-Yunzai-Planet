# Lotus-Yunzai-Planet

`MOPELotus/Lotus-Yunzai-Planet` 是宿主项目 `MOPELotus/Lotus-Yunzai` 的 `plugins/planet` 原生 Bun/TypeScript 子模块，用于提供星布谷地官方战绩资料查询、离线百科图鉴、社区信息查询/上报及公测兑换码查询功能。

本仓库**不是**独立的 TRSS JS 插件，必须随宿主项目一起使用：不单独启动额外 HTTP 服务，不复制 cookie 登录体系，统一游戏/社区签到、注册、排期与重试均由宿主处理。所有提示文案与 i18n 可在宿主管理面板编辑，本子仓仅随包提供简体中文。

星布谷地规范前缀确定为“&”（兼容全角“＆”），同时保留旧前缀“p”、“pp”、“planet”、“#星布谷地”及“#杏鲍菇”。 前缀仅用于选择特定游戏，并不保证每款游戏的所有功能完全通用；星布谷地游戏与社区签到请使用 `&签到` 和 `&社区签到`。 使用“&开启签到”或“&关闭签到”可进行相应游戏签到设置。

## 功能范围

- **官方个人战绩与资料**（需登录，默认档案 1）：
  - 对接官方国服 `hyg_cn`（`prod_gf_cn`）接口，读取 `index`、`role/basicInfo`、`npc/basic`。
  - 星球名片展示昵称与 UID、星球与星系、树等级与登录天数、收集进度、各类数量统计、近期成就及居民好感度。
  - 卡片渲染直接复用宿主 `genshin/panel/personal-record-card.ts` 原模板，不复制独立模板。
- **离线百科图鉴**（匿名可用）：
  - 本仓 `assets/` 目录已内置整理后的静态数据、图标与地图资源，可直接支持离线百科与图鉴查询。
  - 当前采用版本包含：121 料理、317 生物、87 花卉与 48 杂交、17 类 85 作物品种、友邻信息、综合物品 catalog、36 星屿资源/物种与 3 区域星海原图（数字仅代表当前采用版本，不承诺覆盖正式服全部内容）。
- **社区信息与订阅**（接口来自星光小站）：
  - 对接 `https://xbgd.sanha2333.cn/api`，支持菜价、商店、花卉种子、寄售、求购、组队、巨物排行、社区活动、邀请码、谷地工坊、智能问答及公告/热帖/攻略帖。
  - 数据均为社区上报，部分条目当前暂无上报，空列表即无数据，不使用 Mock 填充。仅发布及提交类命令会向站点提交数据（UID 与昵称取自对应登录档案的谷地角色，默认档案 1，星空码通过本模块设置；发布及提交操作将公开游戏名、UID 与星空码）。
  - 订阅提醒按群自愿开启，默认关闭。
  - 以上功能仅提供信息查询与社区发布，**不是**游戏内自动交易或自动钓鱼。
- **官方公告与兑换码**：
  - 官方公告、热帖与攻略查询使用米游社论坛接口，不使用 Mock。
  - 公测首发兑换码：`&公测兑换码` / `&兑换码`（`XBGD1204`，官方截止 `2027-01-03 10:00` 北京时间，需手动在游戏内兑换，并非自动兑换）。

## 安装与运行

本模块作为宿主子模块安装，在宿主根目录执行：

```bash
git clone --recurse-submodules https://github.com/MOPELotus/Lotus-Yunzai.git
cd Lotus-Yunzai
bun run bootstrap
bun start
```

## 命令分类

本模块不维护会话内帮助清单，所有命令文档统一随宿主仓库 GitHub docs 维护，并由帮助站点负责同步构建。

详细用户使用说明见主仓文档：[docs/user/planet.md](https://github.com/MOPELotus/Lotus-Yunzai/blob/main/docs/user/planet.md)。

- **帮助**：`#帮助`、`&帮助`（含 `&社区帮助` 等别名）均只返回统一项目帮助链接 https://www.lotusshared.cn/yunzai/ ，详细命令请查阅主仓 [docs/user/planet.md](https://github.com/MOPELotus/Lotus-Yunzai/blob/main/docs/user/planet.md)。
- **个人战绩/资料**（默认档案 1，支持末尾附加 ` 档案2` 指定档案）：
  - `&战绩` / `&资料` / `&居民` / `#星球名片`
  - `&图鉴`（不带参数查询个人收集进度；带参数如 `&图鉴 草鱼` 则查询离线百科）
- **百科图鉴**：
  - 料理：可执行示例：`&菜谱 草鱼`、`&菜谱 食材 苹果`、`&菜谱 效果 钓鱼之力`、`&菜谱 煮锅`。
  - 生物：`&生物`、`&海洋生物列表`、`&海岸生物列表`、`&陆地生物列表`
  - 种植：`&作物` / `&变异`、`&花卉` / `&杂交`
  - 友邻与物品：`&友邻` / `&礼物` / `&生日`、`&家具` / `&服饰` / `&材料` / `&植物`
  - **星海地图**：支持星屿与星海相关查询及地图查看，常用指令示例：`&星屿`、`&星屿特产 竹笋`（需携带材料参数）、`&星海`、`&地图`。
- **社区工具与兑换码**（详细命令见主仓 [星布谷地文档](https://github.com/MOPELotus/Lotus-Yunzai/blob/main/docs/user/planet.md)）：
  - 查询：菜价 / 商店 / 花卉种子 / 寄售 / 求购 / 组队 / 排行 / 社区活动 / 邀请码 / 谷地工坊 / 智能问答 / 公告 / 热帖 / 攻略帖
  - 操作：`&星空码 CODE`、`&菜价 发布 价格1 价格2 价格3`、`&寄售 发布 物品 数量 价格`、`&求购 发布 物品 数量`、`&组队 发布 游戏 名称 人数 YYYY-MM-DDTHH:mm`、`&组队 加入 编号`、`&排行 提交 物种 尺寸 次数（附截图）`、`&商店 发布 商品`、`&邀请码 链接`、`&提醒 开|关 活动|菜价|截止|资讯|生日`
  - 公测兑换码：`&公测兑换码` / `&兑换码`

## 目录与验证

- `index.ts`：插件宿主入口
- `record-commands.ts` / `record-card.ts` / `record-api.ts`：官方战绩查询与卡片渲染
- `catalog.ts` / `catalog-card.ts`：离线百科查询与卡片渲染
- `community.ts` / `community-api.ts` / `community-state.ts`：社区功能实现
- `launch-code.ts`：首发兑换码功能
- `assets/data`、`assets/images`、`assets/maps`：内置静态数据、图标与地图资源
- `i18n/zh-CN.json`：中文文案配置

- 验证说明：只读查询已做实测，写操作目前仅做 fixture 测试，未向站点实际发布。

## 来源链接

- 上游参考：[Petitopia/Planet-Plugin](https://github.com/Petitopia/Planet-Plugin/tree/57cc3c345f3f3b0296ebd9cbd9870e0113ab79d1)（固定提交 `57cc3c345f3f3b0296ebd9cbd9870e0113ab79d1`）
- 社区接口：星光小站 `https://xbgd.sanha2333.cn/api`
- 公测兑换码公告：[米游社公告 79270201](https://www.miyoushe.com/planet/article/79270201)、[截止时间说明 79269582](https://www.miyoushe.com/planet/article/79269582)
- 详细采用范围与许可说明见 [SOURCES.md](./SOURCES.md) 与 [SOURCES.json](./SOURCES.json)。
