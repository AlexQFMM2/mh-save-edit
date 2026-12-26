// Only these two Arena quests occur in Hunter Arts rev 917516. The numeric
// IDs refer to different tables. Never identify the prerequisite by title.
// Source for the two prerequisites: https://gamepedia.jp/mh-xx/archives/2613
export const arenaRoutes = [
  { nativeId: 'q0020003', artId: 159, star: 2, monsterId: 81, nativeMonster: 68, locationId: 25, nativeMap: 9, reward: 900, prerequisite: 'dex:99', system: 'village' },
  { nativeId: 'q0020005', artId: 135, star: 4, monsterId: 56, nativeMonster: 65, locationId: 26, nativeMap: 10, reward: 1800, prerequisite: 'dex:482', system: 'hub' },
]

const source = 'mhgu:arena-art-v1'

// Reuse the catalog's localized monster names. The private builder checks
// every resulting title and goal against the GU and XX quest archives.
function arenaData(db, route) {
  const { nativeId, monsterId, star, locationId, prerequisite, system } = route
  const monster = db.prepare(`SELECT name_cn,name_en,name_jp FROM catalog_monsters
    WHERE game_id='mhgu' AND monster_id=? AND is_placeholder=0`).get(monsterId)
  const before = db.prepare(`SELECT q.* FROM catalog_quests q JOIN catalog_quest_targets t USING(game_id,quest_key)
    WHERE q.game_id='mhgu' AND q.quest_key=? AND q.system_key=? AND q.star=4 AND t.monster_id=? AND t.slot=1`)
    .get(prerequisite, system, monsterId)
  const map = db.prepare(`SELECT DISTINCT location_name_cn,location_name_en FROM catalog_quests
    WHERE game_id='mhgu' AND location_id=? AND system_key!='arena'`).all(locationId)
  if (!monster || !before || map.length !== 1) throw new Error(`斗技大会任务缺少唯一的本作资料 ${nativeId}`)
  const quest = {
    quest_key: 'mhgu:' + nativeId, native_id: nativeId, availability: 'common',
    name_cn: '讨伐' + monster.name_cn, name_en: 'Grudge Match: ' + monster.name_en, name_jp: monster.name_jp + '討伐',
    goal_cn: '讨伐1头' + monster.name_cn, goal_en: 'Slay a ' + monster.name_en, sub_goal_cn: '', sub_goal_en: '',
    // 1000+ is a local filter group, never a Dex or save ID.
    level_id: 1000 + star, level_name_cn: `斗技大会 ${star}★`, level_name_en: `Arena ${star}★`,
    quest_type_id: 2, quest_type_name_cn: '讨伐', quest_type_name_en: 'Slaying',
    location_id: locationId, ...map[0], time_minutes: 50, fee: 0, reward: route.reward, reward2: 0, hrp: 0, hrp2: 0,
    source, system_key: 'arena', system_name_cn: '斗技大会', rank_key: star === 2 ? 'low' : 'high', star,
  }
  return { quest, before, monster }
}

export function clearBuiltArenaQuests(db) {
  // Called only after the full builder has dropped the derived tables.
  db.prepare("DELETE FROM catalog_quest_targets WHERE game_id='mhgu' AND source=?").run(source)
  db.prepare("DELETE FROM catalog_quests WHERE game_id='mhgu' AND source=?").run(source)
}

export function installArenaQuests(db, indexQuest) {
  for (const route of arenaRoutes) {
    const { quest, before, monster } = arenaData(db, route)
    const key = quest.quest_key
    const fields = Object.keys(quest)
    db.prepare(`INSERT INTO catalog_quests(game_id,source_order,${fields.join(',')})
      SELECT 'mhgu',max(source_order)+1,${fields.map(f => '@' + f).join(',')} FROM catalog_quests WHERE game_id='mhgu'`).run(quest)
    db.prepare(`INSERT INTO catalog_quest_targets(game_id,quest_key,monster_id,slot,source_kind,source)
      VALUES('mhgu',?,?,1,'native-large-slot',?)`).run(key, route.monsterId, source)
    db.prepare(`INSERT INTO catalog_quest_relations(game_id,group_key,source_quest_key,target_quest_key,
      condition_operator,source_text,evidence_status,source) VALUES('mhgu',?,?,?,'all',?,'wiki_only',?)`)
      .run('arena:' + route.nativeId, before.quest_key, key, before.level_name_cn + ' · ' + before.name_cn, 'https://gamepedia.jp/mh-xx/archives/2613')
    // Replace the old unlinked English special reward, including its index.
    const note = `*Unlocks the Arena Quest "${quest.name_en}".`
    db.prepare(`DELETE FROM catalog_quest_special_rewards WHERE game_id='mhgu' AND quest_key=? AND reward_kind='wiki-note' AND name_en=?`).run(before.quest_key, note)
    db.prepare(`DELETE FROM catalog_quest_search_terms WHERE game_id='mhgu' AND quest_key=? AND term_kind='special' AND label=?`).run(before.quest_key, note)
    indexQuest?.(quest, before, monster)
  }
}

export function auditArenaQuests(db) {
  for (const route of arenaRoutes) {
    const { quest } = arenaData(db, route)
    const key = quest.quest_key
    const actual = db.prepare("SELECT * FROM catalog_quests WHERE game_id='mhgu' AND quest_key=?").get(key)
    if (!actual || actual.dex_id != null || Object.keys(quest).some(field => actual[field] !== quest[field])) {
      throw new Error(`斗技大会任务资料不符 ${key}`)
    }
    const rows = db.prepare(`SELECT t.monster_id,r.source_quest_key,h.hunter_art_id FROM catalog_quest_targets t
      JOIN catalog_quest_relations r ON r.game_id=t.game_id AND r.target_quest_key=t.quest_key
      JOIN catalog_hunter_art_quest_refs h ON h.game_id=t.game_id AND h.quest_key=t.quest_key
      WHERE t.game_id='mhgu' AND t.quest_key=? AND r.evidence_status='wiki_only' AND h.evidence_status='wiki_only'`).all(key)
    if (rows.length !== 1 || rows[0].monster_id !== route.monsterId || rows[0].source_quest_key !== route.prerequisite ||
        rows[0].hunter_art_id !== route.artId) throw new Error(`斗技大会任务关联不符 ${key}`)
    const indexed = db.prepare(`SELECT 1 FROM catalog_hunter_arts a
      JOIN catalog_quest_search_terms q ON q.game_id=a.game_id AND q.term_kind='hunterArt' AND q.label=a.name_cn
      JOIN catalog_hunter_art_search_terms h ON h.game_id=a.game_id AND h.hunter_art_id=a.hunter_art_id AND h.term_kind='quest'
      WHERE a.game_id='mhgu' AND a.hunter_art_id=? AND q.quest_key=? AND h.label=?`).get(route.artId, key, quest.name_cn)
    if (!indexed) throw new Error(`斗技大会任务搜索关联缺失 ${key}`)
  }
}
