# P3 任务图鉴：来源、构建与恢复

P3 任务图鉴使用独立的 `QuestCatalogGameId` 和 `P3QuestCatalogRepository`。原生任务键为 `mhp3:q<原生ID>`，活动／挑战参考键为 `mhp3:ref:wiki:<页>:<表>:<行>`。通用 `CatalogGameId` 不扩展到 P3。

## 当前覆盖

- 331 个本体任务和 66 个独立活动／挑战资料。
- 4,128 行奖励、6,442 个支给槽和 909 个已绑定目标关系。
- 奖励保存原始权重、首项保证、条件组和来源。权重不表示整场获得率。
- 支给保留组、槽位、数量和原生顺序。出场配置、训练配置和静态开放条件保留在任务详情 JSON。
- 未审校中文文本显示本作日文原文。原生配信覆盖、完整运行时状态机、精确概率和训练特殊实例继续显示资料缺口。

资料依据为私有 `../research/mhp3/quest-native-20261111/` 与前序 `quest-preflight-20261111/`。构建器不连接宿主机和网络，也不重建词典。

## 离线构建

从完整 P3 库副本生成新输出目录。

```bash
python3 -B tools/mhp3/build_quests.py \
  /path/to/complete/mhp3.sqlite \
  /path/to/research \
  /path/to/new-private-output
python3 -B tools/mhp3/audit_quests.py \
  /path/to/complete/mhp3.sqlite \
  /path/to/new-private-output
```

输出包含 `mhp3.sqlite`、`audit.json` 和 `manifest.json`。失败、缺少成功 manifest 或基库哈希不匹配的目录不得安装。构建校验原有表定义、任务端点、道具／怪物外键、任务数量和 SQLite 完整性。

本地开发安装时先退出应用，备份 `data/mhp3.sqlite`，再将通过审计的数据库复制到忽略目录。P3 运行资料只用于本地验证，不进入 `release` 或公开运行资产。

## API 与页面

`getQuest`、`searchQuests` 和 `getQuestFacets` 通过现有 preload 白名单和 IPC channel 显式分派到 P3 repository。缺少任务表时显示任务资料未安装，道具、怪物和其他 P3 图鉴仍可使用。

任务页复用共享列表、筛选、URL、分页和一级抽屉。任务正文关联到道具、怪物和任务时关闭当前抽屉后定位目标。怪物页同时保留原有独立出没观察和已绑定的原生任务关系。

## 验证

```bash
pnpm typecheck
pnpm exec vitest run --exclude '**/.runtime-assets/**' --minWorkers=1 --maxWorkers=2
pnpm build
```

真实库安装后还需核对本地数据库哈希、旧 P3 图鉴、P3 任务页、1440×900 和 1024×768 窗口。Electron 页面检查与游戏内验证分别记录。
