import { createHash } from 'node:crypto'

// Fingerprint of (part, Dex ID, save ID) checked independently against the
// MHXX save tables, both games' names and per-part native combat fields.
// The names below only produce candidates. Never accept a new projection
// without reviewing it against those sources again.
const verifiedProjection = '6dcef16efae12c1b4e289103f94385d8ba9ff080422d56a3e78292ee58d7b899'
const parts = ['weapon', 'head', 'body']

export function palicoBinding(db) {
  const tables = { weapon: 'weapons', head: 'head', body: 'armor' }
  const candidates = new Map(parts.map(part => [part, db.prepare(
    `SELECT id FROM cn__palico_${tables[part]} WHERE id>0 AND english=? AND rarity=?`
  )]))
  return (part, name, rarity) => {
    const event = name.startsWith('[JP] ')
    const title = event ? name.slice(5).replace(/^F Spirit (Sword|Helm|Armor)$/, 'F Spirits $1') : name
    const rows = candidates.get(part).all(title, event ? 0 : rarity)
    if (rows.length !== 1) throw new Error(`猎猫装备缺少唯一存档映射 ${part} / ${name}`)
    return rows[0].id
  }
}

export function auditPalicoBindings(db) {
  const projection = []
  for (const part of parts) {
    const table = part === 'weapon' ? 'weapons' : 'armors'
    const rows = db.prepare(`SELECT dex_id,save_id FROM catalog_palico_${table}
      WHERE game_id='mhgu' ${part === 'weapon' ? '' : 'AND part=?'} ORDER BY dex_id`).all(...(part === 'weapon' ? [] : [part]))
    for (const row of rows) projection.push([part, row.dex_id, row.save_id])
  }
  if (createHash('sha256').update(JSON.stringify(projection)).digest('hex') !== verifiedProjection) {
    throw new Error('猎猫装备编号与已核对的原生记录不一致')
  }
  return projection.length
}

// Called before inserting the rebuilt catalog, or in the runtime migration.
// Only the latter has existing child records and needs FK enforcement paused.
export function upgradePalicoArmorKey(db) {
  const table = 'catalog_palico_armors'
  const ddl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table).sql
  if (ddl.includes('UNIQUE(game_id,part,save_id)')) return
  if (!ddl.includes('UNIQUE(game_id,save_id)')) throw new Error('未知猎猫防具表结构')
  const indexes = db.prepare('SELECT sql FROM sqlite_master WHERE tbl_name=? AND sql IS NOT NULL AND type IN (\'index\',\'trigger\')').all(table)
  db.exec(ddl.replace(table, 'new_palico_armors').replace('UNIQUE(game_id,save_id)', 'UNIQUE(game_id,part,save_id)'))
  db.exec(`INSERT INTO new_palico_armors SELECT * FROM catalog_palico_armors;
    DROP TABLE catalog_palico_armors;
    ALTER TABLE new_palico_armors RENAME TO catalog_palico_armors;`)
  indexes.forEach(({ sql }) => db.exec(sql))
  db.exec("ANALYZE catalog_palico_armors")
}

export function repairPalicoBindings(db) {
  upgradePalicoArmorKey(db)
  const bind = palicoBinding(db)
  for (const table of ['catalog_palico_weapons', 'catalog_palico_armors']) {
    const part = table.endsWith('weapons') ? "'weapon'" : 'part'
    const rows = db.prepare(`SELECT equipment_id,name_en,rarity,${part} part FROM ${table} WHERE game_id='mhgu'`).all()
    // Stage distinct temporary keys so swapping two IDs cannot violate UNIQUE.
    db.exec(`UPDATE ${table} SET save_id=-equipment_id-1 WHERE game_id='mhgu'`)
    const update = db.prepare(`UPDATE ${table} SET save_id=? WHERE game_id='mhgu' AND equipment_id=?`)
    for (const row of rows) update.run(bind(row.part, row.name_en, row.rarity), row.equipment_id)
  }
  auditPalicoBindings(db)
  db.exec("INSERT OR REPLACE INTO meta VALUES ('palico_save_schema','mhgu-parts-v2')")
}
