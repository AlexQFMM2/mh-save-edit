import { auditPalicoBindings, repairPalicoBindings } from './mhguPalico.mjs'
import { checkHunterArtBindings } from './mhguHunterArts.mjs'

function versions(db) {
  const value = db.prepare('SELECT value FROM meta WHERE key=?').pluck()
  return {
    palico: value.get('palico_save_schema') === 'mhgu-parts-v2',
    arts: value.get('hunter_art_quest_schema') === 'mhgu-917516-v2',
  }
}

export function auditMhguBindings(db) {
  const { palico, arts } = versions(db)
  if (!palico || !arts) throw new Error('请先执行 pnpm data:repair:runtime 更新猎猫装备和狩技任务资料')
  if (db.pragma('foreign_key_check').length) throw new Error('GU 关联端点校验失败')
  return { equipment: auditPalicoBindings(db), quests: checkHunterArtBindings(db) }
}

export function repairMhguBindings(db) {
  const { palico, arts } = versions(db)
  if (palico && arts) return auditMhguBindings(db)
  const foreignKeys = db.pragma('foreign_keys', { simple: true })
  try {
    db.pragma('foreign_keys=OFF')
    return db.transaction(() => {
      if (!palico) repairPalicoBindings(db)
      if (!arts) {
        checkHunterArtBindings(db, true)
        db.exec("INSERT OR REPLACE INTO meta VALUES ('hunter_art_quest_schema','mhgu-917516-v2')")
      }
      return auditMhguBindings(db)
    })()
  } finally { db.pragma(`foreign_keys=${foreignKeys}`) }
}
