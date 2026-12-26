import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { SaveBackups } from '../api/save/backups'

const format = 'mh4g-3ds-citra'
const roots: string[] = []
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'save-backups-'))
  roots.push(root)
  const game = join(root, 'game')
  mkdirSync(game)
  const file = join(game, 'user1')
  writeFileSync(file, 'original')
  return { game, file, backups: new SaveBackups(join(root, 'state')) }
}
afterEach(() => roots.splice(0).forEach(path => rmSync(path, { recursive: true, force: true })))

it('moves only confirmed editor backups, retaining system files and every character', () => {
  const { game, file, backups } = fixture()
  const keep = ['user1', 'system', 'user2', 'user3', 'user1.bak', 'system_backup', 'user1.backup-manual', 'user1.BACK']
  const legacy = ['user1', 'user3'].map(name => name + '.backup-2026-11-30T11-32-00-001Z')
  for (const name of [...keep, ...legacy]) writeFileSync(join(game, name), name)
  expect(backups.legacy(format, file)).toEqual(legacy)
  expect(() => backups.archive(format, file, legacy.slice(0, 1))).toThrow(/重新确认/)
  const archive = backups.archive(format, file, legacy)
  expect(readdirSync(game).sort()).toEqual(keep.sort())
  for (const name of legacy) expect(readFileSync(join(archive, name), 'utf8')).toBe(name)
})

it('separates games and paths, refusing overlapping folders and backup edits', () => {
  const { game, file, backups } = fixture()
  const dir = backups.directory(format, file)
  expect(backups.directory('mh3g-3ds-citra', file)).not.toBe(dir)
  expect(backups.directory(format, join(game, 'user2'))).not.toBe(dir)
  expect(() => new SaveBackups(join(game, 'backups')).directory(format, file)).toThrow(/重叠/)
  expect(() => backups.checkSource(join(dir, 'user1'))).toThrow(/原存档/)
  expect(() => backups.checkSource(join(game, 'system_backup'))).toThrow(/system_backup/)
  expect(readdirSync(game)).toEqual(['user1'])
})

it('does not prune a modified snapshot or unrelated player files', () => {
  const { file, backups } = fixture()
  const dir = backups.directory(format, file)
  for (let i = 0; i < 4; i++) backups.create(format, file, new Map([['user1', Buffer.from([i])]]))
  const oldest = join(dir, backups.versions(dir)[3])
  writeFileSync(join(oldest, 'notes'), 'mine')
  expect(backups.rotate(format, file)).toMatch(/未能清理/)
  expect(readFileSync(join(oldest, 'notes'), 'utf8')).toBe('mine')
  expect(backups.versions(dir)).toHaveLength(4)
})
