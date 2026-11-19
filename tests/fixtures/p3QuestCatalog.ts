import { readFileSync } from 'node:fs'
import type Database from 'better-sqlite3'
import { p3MonsterFixture } from './p3MonsterCatalog'

export function p3QuestFixture(file = ':memory:'): Database.Database {
  const db = p3MonsterFixture(file)
  db.exec(readFileSync('tools/mhp3/quest_schema.sql', 'utf8'))
  db.prepare("INSERT INTO meta VALUES('quest_schema','mhp3-quests-v1')").run()
  const insertQuest = db.prepare(`INSERT INTO p3_quests VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  const detail = (source: 'native' | 'reference') => JSON.stringify({ source: { kind: source, key: source === 'native' ? 'wiki:synthetic:native' : 'wiki:synthetic:reference', label: source === 'native' ? '合成原生' : '合成资料', status: source === 'native' ? 'verified' : 'reference-only' }, nativeId: source === 'native' ? 101 : null, faintDeduction: null, descriptionCn: null, descriptionJp: '合成说明', failureCn: null, failureJp: '时间到', clientCn: null, clientJp: '合成委托人', monsterTextCn: null, monsterTextJp: 'テスト40', textSource: 'native-jp', participationRestrictions: [], goals: [{ kind: 'source', text: '狩猎目标', source: '合成' }], conditions: [], supplies: [], spawns: source === 'native' ? [{ role: 'large', group: 0, slot: 0, nativeMonsterId: 40, rawHex: '00', runtimeGuarantee: 'unknown' }] : [], training: null, notes: [] })
  insertQuest.run('mhp3:q101', 101, 'native', 'wiki:synthetic:native', 0, '合成原生任务', '', '合成原生任务', '狩猎目标', '', '狩猎目标', 'village', '村', 101, '村 1★', 'low', 1, 4, '狩猎', 12, '溪流＜昼＞', 50, 100, 1200, 'key', 0, detail('native'))
  insertQuest.run('mhp3:ref:wiki:1:0:1', null, 'reference', 'wiki:1:0:1', 1, '合成活动任务', '', '合成活动任务', '', '', '', 'event', '活动', 601, '活动 6★', 'other', 6, 5, '连续狩猎', 99, '斗技场', 50, 1000, null, 'normal', 0, detail('reference'))
  db.prepare('INSERT INTO p3_quest_items VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)').run('mhp3:q101', 10, 'reward', '0:32768', 0, null, 1, 25, 'fixed-first', null, 'synthetic')
  db.prepare('INSERT INTO p3_quest_items VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)').run('mhp3:q101', 20, 'supply', '0', 0, 0, 2, null, 'initial', null, 'synthetic')
  db.prepare('INSERT INTO p3_quest_targets VALUES(NULL,?,?,?,?,?,?,?)').run('mhp3:q101', 40, 'target', 0, 0, 'synthetic', JSON.stringify({ role: 'target' }))
  for (const [key, kind, label] of [['mhp3:q101', 'name', '合成原生任务'], ['mhp3:q101', 'goal', '狩猎目标'], ['mhp3:q101', 'id', '101'], ['mhp3:q101', 'reward', '测试材料'], ['mhp3:q101', 'supply', '测试副料'], ['mhp3:ref:wiki:1:0:1', 'name', '合成活动任务']]) {
    db.prepare('INSERT INTO p3_quest_search_terms VALUES(NULL,?,?,?,?)').run(key, kind, label, label)
  }
  return db
}
