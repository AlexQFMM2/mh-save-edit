import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { p3QuestFixture } from './fixtures/p3QuestCatalog'
import { P3QuestCatalogRepository } from '../api/catalog/p3QuestRepository'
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
})
