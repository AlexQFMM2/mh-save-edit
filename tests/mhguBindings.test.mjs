import Database from 'better-sqlite3'
import { expect, it } from 'vitest'
import { hunterArtQuestRefs, hubRank, questConditionFields } from '../tools/runtime/mhguHunterArts.mjs'
import { upgradePalicoArmorKey } from '../tools/runtime/mhguPalico.mjs'

it('uses system, stars and title for every alternative and rejects missing or ambiguous targets', () => {
  const quests = [['hub','集 6★'],['hub','集 G2★'],['village','村 2★'],['hub','集 2★']].map(([system_key,level_name_cn]) => ({ system_key, level_name_cn, name_en: 'Twin Peaks' }))
  const source = 'Complete 2★ Village Quest "Twin Peaks" or G2★ Hunters Hub Quest "Twin Peaks".'
  expect(hunterArtQuestRefs(quests, source)).toEqual([quests[2], quests[1]])
  expect(() => hunterArtQuestRefs(quests.slice(1, 2), source)).toThrow()
  expect(() => hunterArtQuestRefs([...quests, quests[2]], source)).toThrow()
  expect(() => hunterArtQuestRefs(quests, 'Village ★ "Twin Peaks"')).toThrow()
  expect(quests.map(q => hubRank(q.level_name_cn))).toEqual(['high', 'g', null, 'low'])
})

it('resolves unstarred Arena references without falling back to ordinary quests or free text', () => {
  const source = 'Complete the Arena Quest "Twin Peaks".'
  const ordinary = { system_key: 'hub', name_en: 'Twin Peaks', level_name_cn: '集 4★' }
  const arena = { ...ordinary, system_key: 'arena', quest_key: 'mhgu:q0000037', level_name_cn: '斗技大会 4★' }
  expect(hunterArtQuestRefs([ordinary, arena], source)).toEqual([arena])
  expect(() => hunterArtQuestRefs([ordinary], source)).toThrow()
  expect(() => hunterArtQuestRefs([arena, arena], source)).toThrow()
  expect(() => hunterArtQuestRefs([arena], 'Complete the Arena Quest "Twin Peaks')).toThrow()
  expect(() => hunterArtQuestRefs([], 'Complete the Training Quest "Twin Peaks".')).toThrow()
  expect(hunterArtQuestRefs([], 'Complete 5 Village Quests.')).toEqual([])
  expect(() => questConditionFields(arena)).toThrow()
  expect(questConditionFields({ ...arena, before_key: 'dex:8', before_level: '村 4★', before_name: '山路' }))
    .toMatchObject({ arena: { prerequisite: { questKey: 'dex:8', levelNameCn: '村 4★', nameCn: '山路' }, rankAReported: false } })
})

it('allows same-number head and body without losing constraints, indexes or material keys', () => {
  const db = new Database(':memory:')
  try {
    db.exec(`CREATE TABLE catalog_palico_armors (game_id TEXT, equipment_id INTEGER PRIMARY KEY, part TEXT, save_id INTEGER, UNIQUE(game_id,save_id));
      CREATE INDEX idx_part ON catalog_palico_armors(part);
      CREATE TABLE materials (equipment_id INTEGER REFERENCES catalog_palico_armors(equipment_id));
      INSERT INTO catalog_palico_armors VALUES('mhgu',455,'head',101);
      INSERT INTO materials VALUES(455);`)
    db.pragma('foreign_keys=OFF')
    db.transaction(() => { upgradePalicoArmorKey(db); upgradePalicoArmorKey(db) })()
    db.pragma('foreign_keys=ON')
    db.exec("INSERT INTO catalog_palico_armors VALUES('mhgu',456,'body',101)")
    expect(() => db.exec("INSERT INTO catalog_palico_armors VALUES('mhgu',457,'head',101)")).toThrow(/UNIQUE/)
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('index_list(catalog_palico_armors)').map(row => row.name)).toContain('idx_part')
  } finally { db.close() }
})
