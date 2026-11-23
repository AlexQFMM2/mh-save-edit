import type Database from 'better-sqlite3'
import { questCatalogFiltersSchema, questIdentitySchema } from './schemas'
import type { ItemIdentity, MonsterRelationTarget, PageResult, QuestCatalogFacets, QuestCatalogFilters, QuestDetail, QuestIdentity, QuestRelation, QuestReward, QuestSearchMatchKind, QuestSummary } from './types'
import type { P3QuestData, P3QuestSupply } from './p3QuestTypes'
import { normalizeCatalogSearch } from './questRepository'

type Row = Record<string, unknown>
const int = (value: unknown) => Number(value)
const nullable = (value: unknown) => value == null ? null : Number(value)
const bool = (value: unknown) => value === 1 || value === true || value === '1'

function questGoal(row: Row): string {
  const goal = String(row.goal_cn)
  if (!goal) return String(row.goal_jp)
  // The first P3 build used the Japanese title as the Chinese goal.
  if (goal === row.name_jp && JSON.parse(String(row.detail_json)).textSource === 'native-jp') {
    return String(row.goal_jp)
  }
  return goal
}

export function hasP3Quests(db: Database.Database): boolean {
  const version = db.prepare("SELECT value FROM meta WHERE key='quest_schema'").get() as { value: string } | undefined
  if (!version) return false
  if (version.value !== 'mhp3-quests-v1') throw new Error('P3 任务资料版本不匹配，请更新本地任务资料并重启应用。')
  const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('p3_quests','p3_quest_items','p3_quest_targets','p3_quest_search_terms')").all() as { name: string }[]).map(row => row.name))
  if (tables.size !== 4) throw new Error('P3 任务资料不完整，请恢复完整资料库。')
  return true
}

function item(db: Database.Database, itemId: number): ItemIdentity & { nameCn: string; nameEn: string } {
  const row = db.prepare('SELECT name_cn,name_en FROM catalog_items WHERE item_id=?').get(itemId) as { name_cn: string; name_en: string } | undefined
  if (!row) throw new Error(`P3 任务道具端点缺失：${itemId}`)
  return { gameId: 'mhp3', itemId, nameCn: row.name_cn, nameEn: row.name_en }
}

function monster(db: Database.Database, monsterId: number): MonsterRelationTarget {
  const row = db.prepare('SELECT detail_json FROM p3_monsters WHERE monster_id=?').get(monsterId) as { detail_json: string } | undefined
  if (!row) throw new Error(`P3 任务怪物端点缺失：${monsterId}`)
  const detail = JSON.parse(row.detail_json) as { nameCn: string; nameEn: string; iconSmallPath: string | null }
  return { gameId: 'mhp3', monsterId, nameCn: detail.nameCn, nameEn: detail.nameEn, iconPath: detail.iconSmallPath }
}

function optionalMonster(db: Database.Database, monsterId: number): MonsterRelationTarget | null {
  const row = db.prepare('SELECT detail_json FROM p3_monsters WHERE monster_id=?').get(monsterId) as { detail_json: string } | undefined
  if (!row) return null
  const detail = JSON.parse(row.detail_json) as { nameCn: string; nameEn: string; iconSmallPath: string | null }
  return { gameId: 'mhp3', monsterId, nameCn: detail.nameCn, nameEn: detail.nameEn, iconPath: detail.iconSmallPath }
}

function sourceLabel(kind: string) { return kind === 'native' ? 'P3 原生任务' : 'P3 独立资料' }
const searchMatchLabels: Record<string, string> = {
  name: '任务名称', id: '任务 ID', goal: '主目标', subGoal: '副目标', map: '地图', monster: '出现怪物', reward: '报酬道具', supply: '支给道具',
}

export class P3QuestCatalogRepository {
  private readonly quests: Row[]
  private readonly searchTerms: Row[]
  constructor(private readonly db: Database.Database) {
    if (!hasP3Quests(db)) throw new Error('P3 任务资料尚未安装，请安装本地 P3 任务资料后重启应用；其他 P3 图鉴仍可使用。')
    this.quests = db.prepare('SELECT * FROM p3_quests ORDER BY source_order,quest_key').all() as Row[]
    this.searchTerms = db.prepare('SELECT * FROM p3_quest_search_terms ORDER BY row_id').all() as Row[]
  }

  searchQuests(request: QuestCatalogFilters): PageResult<QuestSummary> {
    const filters = questCatalogFiltersSchema.parse(request)
    if (filters.gameId !== 'mhp3') throw new Error('P3 任务身份与游戏不匹配')
    const page = filters.page ?? 1
    const pageSize = Math.min(filters.pageSize ?? 100, 100)
    const query = normalizeCatalogSearch(filters.query ?? '')
    const target = filters.targetQuestKey
    const rows = this.quests.filter(row => {
      if (target) return row.quest_key === target
      if (!filters.includePlaceholders && bool(row.is_placeholder)) return false
      if (filters.system && row.system_key !== filters.system) return false
      if (filters.levelId != null && int(row.level_id) !== filters.levelId) return false
      if (filters.rank && row.rank_key !== filters.rank) return false
      if (filters.questTypeId != null && int(row.quest_type_id) !== filters.questTypeId) return false
      if (filters.locationId != null && int(row.location_id) !== filters.locationId) return false
      if (filters.keyStatus && row.key_status !== filters.keyStatus) return false
      if (query && !this.searchTerms.some(term => term.quest_key === row.quest_key && String(term.normalized_text).includes(query))) return false
      return true
    })
    return { items: rows.slice((page - 1) * pageSize, page * pageSize).map(row => this.toSummary(row, query)), page, pageSize, total: rows.length, hasNext: page * pageSize < rows.length }
  }

  getQuest(identity: QuestIdentity): QuestDetail | null {
    const request = questIdentitySchema.parse(identity)
    if (request.gameId !== 'mhp3') throw new Error('P3 任务身份与游戏不匹配')
    const row = this.quests.find(value => value.quest_key === request.questKey)
    if (!row) return null
    const stored = JSON.parse(String(row.detail_json)) as P3QuestData
    const targets = (this.db.prepare('SELECT * FROM p3_quest_targets WHERE quest_key=? ORDER BY role,group_index,slot,row_id').all(request.questKey) as Row[])
      .map(value => ({ ...monster(this.db, int(value.monster_id)), slot: int(value.slot), sourceKind: String(value.role) }))
    const rewards = (this.db.prepare("SELECT * FROM p3_quest_items WHERE quest_key=? AND item_kind='reward' ORDER BY group_key,ordinal,row_id").all(request.questKey) as Row[])
      .map((value): QuestReward => ({ id: int(value.row_id), groupKey: String(value.group_key), region: '—', item: item(this.db, int(value.item_id)), quantity: nullable(value.quantity), probability: null,
        guaranteed: value.draw_kind === 'fixed-first', p3: { rawWeight: nullable(value.raw_weight), drawKind: String(value.draw_kind), source: String(value.source), condition: value.condition_text == null ? null : String(value.condition_text) } }))
    const supplyRows = (this.db.prepare("SELECT * FROM p3_quest_items WHERE quest_key=? AND item_kind='supply' ORDER BY group_key,slot,ordinal,row_id").all(request.questKey) as Row[])
    const supplies: P3QuestSupply[] = supplyRows.map(value => ({ group: int(value.group_key), slot: int(value.slot), item: item(this.db, int(value.item_id)), quantity: int(value.quantity), delivery: value.draw_kind === 'initial' ? 'initial' : 'unknown', condition: value.condition_text == null ? null : String(value.condition_text), state: null }))
    const detail: P3QuestData = { ...stored, goalJp: String(row.goal_jp), supplies, spawns: (stored.spawns ?? []).map(spawn => ({ ...spawn, monster: optionalMonster(this.db, spawn.nativeMonsterId) })) }
    const relations: QuestRelation[] = []
    return {
      gameId: 'mhp3', questKey: String(row.quest_key), dexId: null, nativeId: row.native_id == null ? null : String(row.native_id), availability: 'common',
      nameCn: String(row.name_cn), nameEn: String(row.name_en), nameJp: String(row.name_jp), goalCn: questGoal(row), goalEn: String(row.goal_en),
      subGoalCn: '', subGoalEn: '', levelId: int(row.level_id), levelNameCn: String(row.level_name_cn), levelNameEn: '', questTypeId: int(row.quest_type_id),
      questTypeNameCn: String(row.quest_type_name_cn), questTypeNameEn: '', locationId: int(row.location_id), locationNameCn: String(row.location_name_cn), locationNameEn: '',
      timeMinutes: nullable(row.time_minutes), fee: nullable(row.fee), reward: nullable(row.reward), reward2: nullable(detail.faintDeduction), hrp: null, hrp2: null,
      monsters: targets, modifiers: [], p3: detail, keyStatus: String(row.key_status) as QuestDetail['keyStatus'], systemKey: String(row.system_key), systemNameCn: String(row.system_name_cn),
      rank: String(row.rank_key) as QuestDetail['rank'], star: nullable(row.star), rewards, specialRewards: [], relations,
    }
  }

  getQuestFacets(): QuestCatalogFacets {
    const rows = this.quests
    const distinct = <T,>(values: T[], key: (value: T) => string | number) => [...new Map(values.map(value => [key(value), value])).values()]
    return {
      systems: distinct(rows.map(row => ({ key: String(row.system_key), nameCn: String(row.system_name_cn), keywords: String(row.system_key) })), value => value.key),
      levels: distinct(rows.map(row => ({ id: int(row.level_id), nameCn: String(row.level_name_cn), keywords: `${row.system_name_cn} ${row.star ?? ''}` })), value => value.id),
      ranks: distinct(rows.map(row => String(row.rank_key) as QuestSummary['rank']), value => value),
      questTypes: distinct(rows.map(row => {
        const id = int(row.quest_type_id)
        const name = id === 0 ? '其他类型' : String(row.quest_type_name_cn)
        return { id, nameCn: name, keywords: name }
      }), value => value.id),
      locations: distinct(rows.map(row => {
        const id = int(row.location_id)
        const name = id === -1 ? '地图编号未收录' : String(row.location_name_cn).split('\n')[0]
        return { id, nameCn: name, keywords: name }
      }), value => value.id),
      availabilities: ['common'],
    }
  }

  getItemRelations(itemId: number): ReturnType<typeof p3QuestItemRelations> { return p3QuestItemRelations(this.db, itemId) }
  getMonsterQuests(monsterId: number): ReturnType<typeof p3MonsterQuestReferences> { return p3MonsterQuestReferences(this.db, monsterId) }

  private toSummary(row: Row, query: string): QuestSummary {
    const term = query ? this.searchTerms.find(value => value.quest_key === row.quest_key && String(value.normalized_text).includes(query)) : undefined
    const kind = term ? String(term.term_kind) : 'name'
    const label = term ? String(term.label) : String(row.name_cn)
    return { gameId: 'mhp3', questKey: String(row.quest_key), dexId: null, availability: 'common', sourceKind: String(row.source_kind) as 'native' | 'reference',
      nameCn: String(row.name_cn), nameEn: String(row.name_en), levelId: int(row.level_id), levelNameCn: String(row.level_name_cn), systemKey: String(row.system_key),
      systemNameCn: String(row.system_name_cn), rank: String(row.rank_key) as QuestSummary['rank'], star: nullable(row.star), questTypeId: int(row.quest_type_id), questTypeNameCn: String(row.quest_type_name_cn),
      locationId: int(row.location_id), locationNameCn: String(row.location_name_cn), goalCn: questGoal(row), keyStatus: String(row.key_status) as QuestSummary['keyStatus'], isPlaceholder: bool(row.is_placeholder),
      match: term ? { kind: (['name', 'id', 'goal', 'subGoal', 'map', 'monster', 'reward', 'supply'].includes(kind) ? kind : 'name') as QuestSearchMatchKind, label, reason: `命中：${searchMatchLabels[kind] ?? '任务资料'}·${label}` } : null }
  }
}

export function p3QuestItemRelations(db: Database.Database, itemId: number) {
  if (!hasP3Quests(db)) return []
  const rows = db.prepare("SELECT i.*,q.name_cn,q.name_jp,q.source_kind FROM p3_quest_items i JOIN p3_quests q USING(quest_key) WHERE i.item_id=? ORDER BY q.source_order,i.item_kind,i.ordinal").all(itemId) as Row[]
  return rows.map(row => ({ id: -int(row.row_id), sourceKind: 'quest' as const, usageKind: null, targetId: null, targetName: String(row.name_cn), quantity: nullable(row.quantity), probability: null, rank: null, relatedItems: [], relatedQuest: { gameId: 'mhp3' as const, questKey: String(row.quest_key), nameCn: String(row.name_cn), nameEn: String(row.name_jp) }, metadata: { details: row.item_kind === 'supply' ? '支给品配置' : `报酬组 ${String(row.group_key)}`, source: sourceLabel(String(row.source_kind)), probabilitySource: row.raw_weight == null ? '资料未提供权重' : `原始权重 ${String(row.raw_weight)}` } }))
}

export function p3MonsterQuestReferences(db: Database.Database, monsterId: number) {
  if (!hasP3Quests(db)) return []
  const rows = db.prepare("SELECT t.*,q.name_cn,q.name_jp,q.source_kind,q.level_name_cn FROM p3_quest_targets t JOIN p3_quests q USING(quest_key) WHERE t.monster_id=? ORDER BY q.source_order,t.group_index,t.slot,t.row_id").all(monsterId) as Row[]
  return rows.map(row => ({ gameId: 'mhp3' as const, questKey: String(row.quest_key), dexId: null, nativeId: null, availability: 'common' as const, nameCn: String(row.name_cn), nameEn: '', nameJp: String(row.name_jp), goalCn: '', goalEn: '', subGoalCn: '', subGoalEn: '', levelId: 0, levelNameCn: String(row.level_name_cn), levelNameEn: '', questTypeId: 0, questTypeNameCn: '', questTypeNameEn: '', locationId: -1, locationNameCn: '', locationNameEn: '', timeMinutes: null, fee: null, reward: null, reward2: null, hrp: null, hrp2: null, monsters: [], modifiers: [], sourceKind: String(row.role) }))
}
