# P3 任务图鉴

P3 任务图鉴使用独立的 `QuestCatalogGameId` 和 `P3QuestCatalogRepository`。原生任务键为 `mhp3:q<原生ID>`，活动／挑战参考键为 `mhp3:ref:wiki:<页>:<表>:<行>`。任务键保持稳定，中文译名用于显示和搜索。

v0.1.18 的 Windows 包已内置 P3 任务图鉴。源码开发可使用 [运行资源 v9](https://github.com/AlexQFMM2/mh-save-edit/releases/tag/runtime-assets-v9)。

## 覆盖范围

- 331 个本体任务，另有 52 条活动和 14 条挑战独立资料。本体覆盖村、集会浴场、温泉、饮料和训练。任务页显示中日文目标、地图、位阶、参加限制和有据数值。
- 奖励含 4,128 行，支给含 6,442 槽。常规组首项保证和后续随机池共用原生表，固定首项也在随机池中。界面展示原始权重、已确认的奖励组及支给交付类型。
- 原生目标使用目标字段中的本作身份。任务和怪物可按目标、大／小型配置、额外出场和乱入反查。同一怪物的多个角色归到一条任务记录。配置状态与实际出场时机各有覆盖边界。
- 46 条任务有可阅读的开放条件，包含温泉、饮料、演习及有据的紧急任务门槛。前置关系区分同时满足、满足任一和数量门槛，反向关系链接到依赖任务的条件详情。
- 28 条本体训练保存 52 套训练配置，展示已绑定的武器、防具、道具及评级时间。保留评级点数、特殊护石和零号防具实例的研究边界。
- 66 条独立资料的地图、时间、报酬与契约金按各自来源表布局提取。原生配信身份、历史全量覆盖、整场精确概率及完整出场时序仍待核验。

`mhp3-quests-v2` 追加任务依赖表。v1 运行库仍可读取，页面提示资料版本，按本作规则修正可确定的本体位阶和首项保证，活动／挑战的旧时限和契约金显示为缺资料。缺任务模块时保留其他图鉴入口。

## 本地离线重建

以当前完整 P3 运行库为基库，分别生成原文版与中文审定版。构建只在新输出副本上替换任务模块。已知 v1 和 v2 均可作为基库，源 SQLite 保持只读。

```bash
python3 -B tools/mhp3/build_quests.py \
  /path/to/complete/mhp3.sqlite /path/to/research /path/to/new-original
python3 -B tools/mhp3/build_quests.py \
  /path/to/complete/mhp3.sqlite /path/to/research /path/to/new-localized \
  --localization /path/to/review.json
python3 -B tools/mhp3/audit_quests.py \
  /path/to/complete/mhp3.sqlite /path/to/new-localized \
  --research-root /path/to/research \
  --previous /path/to/new-original/mhp3.sqlite \
  --localization /path/to/review.json
```

冻结输入来自私有 `mhp3/quest-native-20261111/` 与 `mhp3/quest-preflight-20261111/`。中文审定输入绑定任务键、字段原文、来源位置和 GU 术语快照。构建生成 `manifest.json`，记录实际输入、基库和输出哈希。审计比对任务身份、原文绑定、相关端点、其他 P3 表、完整性和外键。任务补充使用现有道具身份，配套词典继续使用现有版本。

本地安装前退出应用、备份旧库、核验成功 manifest 与审计，然后原子替换 `data/mhp3.sqlite` 并重启。恢复时同样先退出应用，校验旧库指纹再替换。当前交付、证据及备份位置见 [P3 任务交接](../handoffs/mhp3-quest-catalog/codex.md)。

## API 与验收

任务查询沿用 `getQuest`、`searchQuests`、`getQuestFacets` 的 preload 白名单和 IPC，按作品进入只读 repository。正文中的道具、怪物、前置任务通过一级抽屉预览。抽屉内的关联先关闭抽屉，再定位相应图鉴。

```bash
python3 -B -m unittest tests.test_mhp3_quest_localization tests.test_mhp3_quest_fields
pnpm typecheck
pnpm exec vitest run --exclude '**/.runtime-assets/**' --minWorkers=1 --maxWorkers=2
pnpm build
```

本地真实资料验收覆盖 1440×900 与 1024×768、任务条件、训练详情、支给报酬、同层抽屉和历史定位。Windows 实包与游戏验证分别记录。
