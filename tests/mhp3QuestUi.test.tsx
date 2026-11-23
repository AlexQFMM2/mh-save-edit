// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { P3QuestCatalogRepository } from '../api/catalog/p3QuestRepository'
import { QuestDetailPanel } from '../ui/components/QuestDetailPanel/QuestDetailPanel'
import { QuestList } from '../ui/components/QuestList/QuestList'
import { p3QuestFixture } from './fixtures/p3QuestCatalog'

afterEach(cleanup)

it('shows P3 translations and exposes the matching originals without advertising review status', () => {
  const db = p3QuestFixture()
  try {
    db.prepare(`UPDATE p3_quests SET name_cn='中文标题', name_jp='テスト任務',
      goal_cn='捕获测试怪物', goal_jp='モンスターを捕獲',
      detail_json=json_set(detail_json, '$.descriptionCn', '中文说明', '$.descriptionJp', '日本語の説明',
        '$.clientJp', '依頼人', '$.monsterTextCn', '测试怪物', '$.textSource', 'reviewed')
      WHERE native_id=101`).run()
    const repo = new P3QuestCatalogRepository(db)
    render(<QuestDetailPanel quest={repo.getQuest({ gameId: 'mhp3', questKey: 'mhp3:q101' })}
      loading={false} onSelectMonster={vi.fn()} />)
    expect(screen.getByRole('heading', { name: '中文标题' })).toBeTruthy()
    expect(screen.getByText('捕获测试怪物')).toBeTruthy()
    expect(screen.getByText('中文说明')).toBeTruthy()
    expect(screen.getByRole('button', { name: '状态测试' })).toBeTruthy()
    expect(screen.getByText('依頼人').getAttribute('lang')).toBe('ja')
    const summary = screen.getByText('日文原文')
    fireEvent.click(summary)
    expect(summary.closest('details')?.open).toBe(true)
    expect(screen.getByText('モンスターを捕獲')).toBeTruthy()
    expect(screen.getByText('日本語の説明')).toBeTruthy()
    expect(screen.queryByText(/未审阅|已审阅/)).toBeNull()
  } finally {
    db.close()
  }
})

it('labels an unavailable goal and independent reference source', () => {
  const db = p3QuestFixture()
  try {
    const repo = new P3QuestCatalogRepository(db)
    render(<QuestDetailPanel quest={repo.getQuest({ gameId: 'mhp3', questKey: 'mhp3:ref:wiki:1:0:1' })}
      loading={false} onSelectMonster={vi.fn()} />)
    expect(screen.getByText('未收录')).toBeTruthy()
    expect(screen.getByText(/P3 独立资料/)).toBeTruthy()
    expect(screen.getByText('怪物关联未收录。')).toBeTruthy()
  } finally {
    db.close()
  }
})

it('uses one appearance card per resolved P3 monster identity and keeps distinct same-name monsters', () => {
  const db = p3QuestFixture()
  try {
    const spawns = [40, 40, 69, 36, 37].map((nativeMonsterId, slot) => ({
      role: 'small', group: 0, slot, nativeMonsterId, rawHex: '00', runtimeGuarantee: 'unknown',
    }))
    db.prepare("UPDATE p3_quests SET detail_json=json_set(detail_json, '$.spawns', json(?)) WHERE native_id=101").run(JSON.stringify(spawns))
    const repo = new P3QuestCatalogRepository(db)
    const onSelectMonster = vi.fn()
    render(<QuestDetailPanel quest={repo.getQuest({ gameId: 'mhp3', questKey: 'mhp3:q101' })}
      loading={false} onSelectMonster={onSelectMonster} />)
    const appearances = screen.getByRole('heading', { name: '出现怪物' }).closest('section')!
    const cards = within(appearances).getAllByRole('button')
    expect(cards).toHaveLength(3)
    expect(within(appearances).getAllByRole('button', { name: '状态测试' })).toHaveLength(1)
    expect(within(appearances).getAllByRole('button', { name: '同名测试' })).toHaveLength(2)
    for (const card of cards) fireEvent.click(card)
    expect(onSelectMonster.mock.calls.map(([id]) => id)).toEqual([40, 36, 37])
    expect(screen.queryByRole('heading', { name: '出场配置' })).toBeNull()
    expect(screen.queryByText(/原生编号 69/)).toBeNull()
  } finally {
    db.close()
  }
})

it('selects the quest once when opening it from the title button', () => {
  const db = p3QuestFixture()
  try {
    const repo = new P3QuestCatalogRepository(db)
    const onSelect = vi.fn()
    render(<QuestList items={repo.searchQuests({ gameId: 'mhp3' }).items}
      loading={false} error={undefined} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('button', { name: '合成原生任务' }))
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith('mhp3:q101')
    fireEvent.click(screen.getByRole('cell', { name: '狩猎目标' }))
    expect(onSelect).toHaveBeenCalledTimes(2)
  } finally {
    db.close()
  }
})
