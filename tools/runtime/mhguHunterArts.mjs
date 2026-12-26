import { auditArenaQuests, installArenaQuests } from './mhguArena.mjs'

export const hunterArtSchema = 'mhgu-917516-v3'

// The English "G 1★" label on ordinary Hub quests is also used for Guild.
// Only the separate G marker in the local level label indicates G rank.
export function hubRank(level) {
  const match = /^集 (G?)(\d+)★$/u.exec(level)
  if (!match) return null
  return match[1] ? 'g' : Number(match[2]) <= 3 ? 'low' : 'high'
}

export function hunterArtQuestRefs(quests, source) {
  const arena = /^Complete the Arena Quest\s+["“]([^"”]+)["”]\.?$/iu.exec(source)
  if (arena) {
    const matches = quests.filter(q => q.system_key === 'arena' && q.name_en === arena[1])
    if (matches.length !== 1) throw new Error(`斗技大会任务无法唯一定位 ${arena[1]}`)
    return matches
  }
  // Revision 917516 has one missing closing quote at the end of a sentence.
  const links = [...source.matchAll(/(G?\d+)★\s*(Village|Hunters Hub)\s*Quest\s*"([^"]+)(?:"|\.$)/giu)]
  if (links.length !== (source.match(/★/gu) ?? []).length || links.length !== (source.match(/\bQuest\b/giu) ?? []).length) {
    throw new Error(`无法解析狩技任务条件 ${source}`)
  }
  return links.map(([, star, system, title]) => {
    const village = system.toLowerCase() === 'village'
    const level = (village ? '村 ' : '集 ') + star.toUpperCase() + '★'
    const matches = quests.filter(q => q.system_key === (village ? 'village' : 'hub') &&
      q.level_name_cn === level && q.name_en.toLowerCase() === title.trim().toLowerCase())
    if (matches.length !== 1) throw new Error(`狩技任务无法唯一定位 ${level} / ${title}`)
    return matches[0]
  })
}

export function questConditionFields(q) {
  const fields = { questKey: q.quest_key, nameCn: q.name_cn, nameEn: q.name_en, levelNameCn: q.level_name_cn }
  if (q.system_key === 'arena') {
    if (!q.before_key) throw new Error(`斗技大会缺少前置任务 ${q.quest_key}`)
    fields.arena = {
      prerequisite: { questKey: q.before_key, nameCn: q.before_name, levelNameCn: q.before_level },
      // https://gamepedia.jp/mh-xx/archives/2254 lists A for Haste Rain II only.
      rankAReported: q.quest_key === 'mhgu:q0020005',
    }
  }
  return fields
}

export function guQuests(db) {
  return db.prepare(`SELECT q.quest_key,q.system_key,q.level_name_cn,q.name_cn,q.name_en,q.name_jp,q.rank_key,
    p.quest_key before_key,p.name_cn before_name,p.level_name_cn before_level
    FROM catalog_quests q LEFT JOIN catalog_quest_relations r ON q.system_key='arena'
      AND r.game_id=q.game_id AND r.target_quest_key=q.quest_key AND r.evidence_status!='conflict'
    LEFT JOIN catalog_quests p ON p.game_id=r.game_id AND p.quest_key=r.source_quest_key
    WHERE q.game_id='mhgu'`).all()
}

function questConditions(condition) {
  if (condition.kind === 'quest') return [condition]
  return (condition.conditions ?? []).flatMap(questConditions)
}

export function checkHunterArtBindings(db, repair = false) {
  if (repair) installMissingArenaQuests(db)
  const quests = guQuests(db)
  const refs = db.prepare("SELECT * FROM catalog_hunter_art_quest_refs WHERE game_id='mhgu' AND hunter_art_id=? ORDER BY relation_order")
  const rewards = db.prepare("SELECT row_id,quest_key FROM catalog_quest_special_rewards WHERE game_id='mhgu' AND reward_kind='hunter-art' AND hunter_art_id=? ORDER BY row_id")
  let count = 0
  for (const q of quests) {
    const rank = q.system_key === 'hub' && hubRank(q.level_name_cn)
    if (!rank || rank === q.rank_key) continue
    if (!repair) throw new Error(`集会所任务等级错误 ${q.quest_key}`)
    db.prepare("UPDATE catalog_quests SET rank_key=? WHERE game_id='mhgu' AND quest_key=?").run(rank, q.quest_key)
  }
  const unlocks = db.prepare("SELECT * FROM catalog_hunter_art_unlocks WHERE game_id='mhgu'").all()
  const coveredIds = new Set(unlocks.map(row => row.hunter_art_id))
  const visible = db.prepare("SELECT hunter_art_id FROM catalog_hunter_arts WHERE game_id='mhgu' AND is_placeholder=0").all()
  if (visible.length !== 178 || unlocks.length !== visible.length || visible.some(row => !coveredIds.has(row.hunter_art_id))) {
    throw new Error('狩技解锁条件覆盖异常')
  }
  for (const row of unlocks) {
    if (Number(row.source_revision) !== 917516) throw new Error('狩技条件来源版本已变更')
    const id = row.hunter_art_id
    const expected = hunterArtQuestRefs(quests, row.source_text)
    let json = JSON.parse(row.condition_json)
    if (repair && json.kind === 'arenaQuest' && expected[0]?.system_key === 'arena' && json.name === expected[0].name_en) {
      const q = expected[0]
      json = { kind: 'quest', ...questConditionFields(q), afterNpcConversation: false }
      db.prepare("UPDATE catalog_hunter_art_unlocks SET unlock_kind='quest' WHERE row_id=?").run(row.row_id)
      db.prepare(`INSERT INTO catalog_hunter_art_quest_refs(game_id,hunter_art_id,quest_key,relation_order,condition_operator,after_npc_conversation,evidence_status)
        VALUES('mhgu',?,?,0,'all',0,'wiki_only')`).run(id, q.quest_key)
      db.prepare(`INSERT INTO catalog_quest_special_rewards(game_id,quest_key,reward_kind,name_cn,name_en,name_jp,hunter_art_id,evidence_status,source)
        SELECT game_id,?,'hunter-art',name_cn,name_en,name_jp,hunter_art_id,'wiki_only','MHGU: Hunter Arts rev 917516'
        FROM catalog_hunter_arts WHERE game_id='mhgu' AND hunter_art_id=?`).run(q.quest_key, id)
    } else if (json.kind === 'arenaQuest' || (expected[0]?.system_key === 'arena' && row.unlock_kind !== 'quest')) {
      throw new Error(`斗技大会狩技条件未关联 #${id}`)
    }
    const nodes = questConditions(json)
    const links = refs.all(id)
    const reverse = rewards.all(id)
    if ([nodes, links, reverse].some(list => list.length !== expected.length)) throw new Error(`狩技任务数量不符 #${id}`)
    expected.forEach((q, i) => {
      const link = links[i]
      const reward = reverse.find(r => r.quest_key === link.quest_key)
      if (!reward || link.relation_order !== i || nodes[i].questKey !== link.quest_key) throw new Error(`狩技双向关联不一致 #${id}`)
      if (q.quest_key !== link.quest_key) {
        if (!repair) throw new Error(`狩技任务定位错误 #${id}`)
        db.prepare('UPDATE catalog_hunter_art_quest_refs SET quest_key=? WHERE row_id=?').run(q.quest_key, link.row_id)
        db.prepare('UPDATE catalog_quest_special_rewards SET quest_key=? WHERE row_id=?').run(q.quest_key, reward.row_id)
      }
      Object.assign(nodes[i], questConditionFields(q))
      count++
    })
    if (JSON.stringify(json) !== row.condition_json) {
      if (!repair) throw new Error(`狩技任务条件不一致 #${id}`)
      db.prepare('UPDATE catalog_hunter_art_unlocks SET condition_json=? WHERE row_id=?').run(JSON.stringify(json), row.row_id)
    }
  }
  if (count !== 209) throw new Error(`狩技任务覆盖异常 ${count}`)
  if (repair) rebuildSearch(db)
  auditArenaQuests(db)
  return count
}

function installMissingArenaQuests(db) {
  if (db.prepare("SELECT 1 FROM catalog_quests WHERE game_id='mhgu' AND system_key='arena'").get()) return
  const insert = db.prepare("INSERT INTO catalog_quest_search_terms(game_id,quest_key,term_kind,label,normalized_text) VALUES('mhgu',?,?,?,?)")
  installArenaQuests(db, (quest, before, monster) => {
    const term = (kind, label, key = quest.quest_key) => insert.run(key, kind, label, normalizeSearch(label))
    for (const lang of ['cn', 'en', 'jp']) {
      const field = 'name_' + lang
      term('name', quest[field])
      term('relatedQuest', before[field])
      term('relatedQuest', quest[field], before.quest_key)
    }
    for (const lang of ['cn', 'en']) {
      term('goal', quest['goal_' + lang])
      term('map', quest['location_name_' + lang])
      term('monster', monster['name_' + lang])
    }
    term('id', quest.quest_key)
  })
}

function rebuildSearch(db) {
  db.exec("DELETE FROM catalog_quest_search_terms WHERE game_id='mhgu' AND term_kind='hunterArt'; DELETE FROM catalog_hunter_art_search_terms WHERE game_id='mhgu' AND term_kind='quest'")
  const byQuest = db.prepare("INSERT INTO catalog_quest_search_terms(game_id,quest_key,term_kind,label,normalized_text) VALUES('mhgu',?,'hunterArt',?,?)")
  const byArt = db.prepare("INSERT INTO catalog_hunter_art_search_terms(game_id,hunter_art_id,term_kind,label,normalized_text) VALUES('mhgu',?,'quest',?,?)")
  for (const row of db.prepare(`SELECT r.quest_key,r.hunter_art_id,q.name_cn,q.name_en,q.name_jp,a.name_cn cn,a.name_en en,a.name_jp jp
    FROM catalog_hunter_art_quest_refs r JOIN catalog_quests q USING(game_id,quest_key)
    JOIN catalog_hunter_arts a USING(game_id,hunter_art_id) WHERE r.game_id='mhgu' ORDER BY r.row_id`).all()) {
    for (const label of [row.cn, row.en, row.jp]) byQuest.run(row.quest_key, label, normalizeSearch(label))
    for (const label of [row.name_cn, row.name_en, row.name_jp]) byArt.run(row.hunter_art_id, label, normalizeSearch(label))
  }
}

export function normalizeSearch(value) {
  return String(value ?? '').trim()
    .replace(/^狩技\s*[：:]\s*/u, '')
    .replace(/Ⅲ/gu, '3').replace(/Ⅱ/gu, '2').replace(/Ⅰ/gu, '1')
    .replace(/\bIII\b/giu, '3').replace(/\bII\b/giu, '2').replace(/\bI\b/giu, '1')
    .normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\s\p{P}\p{S}]+/gu, '')
}
