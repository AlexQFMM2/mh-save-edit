import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { p3QuestFixture } from './fixtures/p3QuestCatalog'
import { P3QuestCatalogRepository, p3MonsterQuestReferences } from '../api/catalog/p3QuestRepository'
import { P3ItemCatalogRepository } from '../api/catalog/p3ItemRepository'
import { questCatalogFiltersSchema, questIdentitySchema } from '../api/catalog/schemas'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, payload: unknown) => any>())
vi.mock('electron', () => ({ ipcMain: { handle: (name: string, fn: (event: unknown, payload: unknown) => any) => handlers.set(name, fn), removeHandler: (name: string) => handlers.delete(name) } }))
import { catalogChannels, registerCatalogIpc } from '../api/catalog/ipc'

const cleanup: (() => void)[] = []
afterEach(() => { cleanup.splice(0).reverse().forEach(fn => fn()); handlers.clear() })

describe('P3 quest catalog', () => {
  it('keeps P3 task identities separate from the common catalog domain', () => {
    expect(questIdentitySchema.safeParse({ gameId: 'mhp3', questKey: 'mhp3:q101' }).success).toBe(true)
    expect(questIdentitySchema.safeParse({ gameId: 'mhp3', questKey: 'mhp3:ref:wiki:1:0:1' }).success).toBe(true)
    expect(questIdentitySchema.safeParse({ gameId: 'mhp3', questKey: 'dex:101' }).success).toBe(false)
    expect(questCatalogFiltersSchema.safeParse({ gameId: 'mhp3', availability: 'common' }).success).toBe(false)
  })

  it('searches native and reference tasks and returns P3 reward and supply identities', () => {
    const db = p3QuestFixture(); cleanup.push(() => db.close())
    const repo = new P3QuestCatalogRepository(db)
    expect(repo.searchQuests({ gameId: 'mhp3' }).total).toBe(2)
    expect(repo.searchQuests({ gameId: 'mhp3', query: '101' }).items[0].questKey).toBe('mhp3:q101')
    expect(repo.searchQuests({ gameId: 'mhp3', query: '测试材料' }).items[0].match).toMatchObject({ kind: 'reward' })
    expect(repo.searchQuests({ gameId: 'mhp3', query: '测试副料' }).items[0].match).toMatchObject({ kind: 'supply', reason: expect.stringContaining('支给道具') })
    const detail = repo.getQuest({ gameId: 'mhp3', questKey: 'mhp3:q101' })!
    expect(detail.rewards[0]).toMatchObject({ item: { gameId: 'mhp3', itemId: 10 }, guaranteed: true, p3: { rawWeight: 25 } })
    expect(detail.p3?.supplies?.[0].item).toMatchObject({ gameId: 'mhp3', itemId: 20 })
    expect(detail.p3?.spawns[0].monster).toMatchObject({ gameId: 'mhp3', monsterId: 40 })
    expect(detail.monsters[0]).toMatchObject({ gameId: 'mhp3', monsterId: 40, sourceKind: 'target' })
  })

  it('exposes reciprocal item and monster links through IPC', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mhp3-quest-'))
    p3QuestFixture(join(dir, 'mhp3.sqlite')).close()
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    cleanup.push(registerCatalogIpc(dir))
    const call = (channel: string, payload: unknown) => handlers.get(channel)!(null, payload)
    const item = call(catalogChannels.getItem, { gameId: 'mhp3', itemId: 10 })
    expect(item.relations.some((row: any) => row.sourceKind === 'quest' && row.relatedQuest.questKey === 'mhp3:q101')).toBe(true)
  })

  it('corrects old basic reward labels without trusting unsupported reference time or fee', () => {
    const db = p3QuestFixture()
    cleanup.push(() => db.close())
    db.prepare("UPDATE p3_quests SET system_key='guild', star=8, rank_key='g' WHERE native_id=101").run()
    db.prepare(`INSERT INTO p3_quest_items VALUES(NULL,'mhp3:q101',20,'reward','0:32768',1,NULL,2,75,'fixed-first',NULL,'synthetic')`).run()
    const repo = new P3QuestCatalogRepository(db)
    expect(repo.searchQuests({ gameId: 'mhp3', rank: 'high' }).total).toBe(1)
    const native = repo.getQuest({ gameId: 'mhp3', questKey: 'mhp3:q101' })!
    expect(native.rewards.map(reward => reward.guaranteed)).toEqual([true, false])
    const reference = repo.getQuest({ gameId: 'mhp3', questKey: 'mhp3:ref:wiki:1:0:1' })!
    expect(reference).toMatchObject({ timeMinutes: null, fee: null })
  })

  it('groups configured monster roles and opens prerequisites through the isolated quest service', () => {
    const db = p3QuestFixture()
    cleanup.push(() => db.close())
    const reference = 'mhp3:ref:wiki:1:0:1'
    db.prepare("UPDATE meta SET value='mhp3-quests-v2' WHERE key='quest_schema'").run()
    db.prepare(`INSERT INTO p3_quest_targets VALUES(NULL,'mhp3:q101',40,'large',0,1,'synthetic','{}')`).run()
    db.prepare("UPDATE p3_quests SET detail_json=json_set(detail_json,'$.conditions',json(?)) WHERE quest_key=?").run(
      JSON.stringify([{kind: 'any', text: '完成以下任一任务', questKeys: ['mhp3:q101']}]), reference)
    db.prepare('INSERT INTO p3_quest_dependencies VALUES (?,?)').run(reference, 'mhp3:q101')
    const repo = new P3QuestCatalogRepository(db)
    expect(p3MonsterQuestReferences(db, 40)).toEqual([
      expect.objectContaining({ questKey: 'mhp3:q101', p3Roles: expect.arrayContaining(['large', 'target']) }),
    ])
    expect(repo.getQuest({ gameId: 'mhp3', questKey: reference })?.p3?.conditionQuests).toEqual([
      expect.objectContaining({ questKey: 'mhp3:q101' }),
    ])
    expect(repo.getQuest({ gameId: 'mhp3', questKey: 'mhp3:q101' })?.relations).toEqual([
      expect.objectContaining({ direction: 'unlocks', quest: expect.objectContaining({ questKey: reference }) }),
    ])
  })

  it('projects the localized goal, Japanese fallback and source gaps through the existing IPC', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mhp3-quest-text-'))
    const db = p3QuestFixture(join(dir, 'mhp3.sqlite'))
    db.prepare("UPDATE p3_quests SET name_jp='テスト任務', goal_jp='原文目標', goal_cn='已审主目标', detail_json=json_set(detail_json,'$.descriptionCn','已审说明','$.textSource','reviewed') WHERE native_id=101").run()
    db.prepare("UPDATE p3_quests SET name_jp='テスト配信', goal_jp='別の目的', goal_cn='テスト配信', quest_type_id=0, location_id=-1 WHERE native_id IS NULL").run()
    for (const label of ['合成原生任务', 'テスト任務', '已审主目标', '原文目標']) {
      db.prepare("INSERT INTO p3_quest_search_terms (quest_key,term_kind,label,normalized_text) VALUES ('mhp3:q101','name',?,?)").run(label, label)
    }
    db.close()
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    cleanup.push(registerCatalogIpc(dir))
    const call = (channel: string, payload: unknown) => handlers.get(channel)!(null, payload)
    const native = { gameId: 'mhp3', questKey: 'mhp3:q101' }
    const reference = { gameId: 'mhp3', questKey: 'mhp3:ref:wiki:1:0:1' }
    expect(call(catalogChannels.getQuest, native)).toMatchObject({ goalCn: '已审主目标', p3: { goalJp: '原文目標', descriptionCn: '已审说明' } })
    expect(call(catalogChannels.getQuest, reference)).toMatchObject({ goalCn: '別の目的', p3: { source: { kind: 'reference' } } })
    for (const query of ['已审主目标', '原文目標', 'テスト任務']) {
      expect(call(catalogChannels.searchQuests, { gameId: 'mhp3', query }).items).toEqual([
        expect.objectContaining({ questKey: native.questKey, goalCn: '已审主目标' }),
      ])
    }
    expect(call(catalogChannels.searchQuests, { gameId: 'mhp3', locationId: -1 }).items[0].goalCn).toBe('別の目的')
    expect(call(catalogChannels.getQuestFacets, 'mhp3').locations).toContainEqual(expect.objectContaining({ id: -1, nameCn: '地图编号未收录' }))
  })
})
