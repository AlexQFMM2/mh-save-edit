import type Database from 'better-sqlite3'

// Older full catalogs used Dex IDs as save IDs and first-match quest links.
// Scope the guard to these modules. Minimal save-only catalogs may lack them.
const checked = { palico: new WeakSet<Database.Database>(), quests: new WeakSet<Database.Database>() }

export function assertGuBindings(db: Database.Database, domain: keyof typeof checked) {
  if (checked[domain].has(db)) return
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='catalog_palico_sources'").get()) {
    const version = db.prepare('SELECT value FROM meta WHERE key=?').pluck()
    const current = domain === 'palico' ? version.get('palico_save_schema') === 'mhgu-parts-v2'
      : version.get('hunter_art_quest_schema') === 'mhgu-917516-v3'
    if (!current) throw new Error('GU / XX ' + (domain === 'palico' ? '猎猫装备' : '狩技任务') + '资料过旧，请更新应用和配套资料。开发环境可运行 pnpm data:repair:runtime。')
  }
  checked[domain].add(db)
}
