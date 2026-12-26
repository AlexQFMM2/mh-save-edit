import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { SaveFormatId } from './types'
import { pspSaveFormat } from './psp/format'

type Files = Map<string, Buffer>
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const versionPattern = /^(\d{13})-[a-f0-9-]{36}$/
const metadata = '.mh-backup.json'
function within(parent: string, path: string) {
  const rel = relative(parent, path)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}
function writeDurable(path: string, data: Buffer) {
  const fd = openSync(path, 'wx', 0o600)
  try { writeFileSync(fd, data); fsyncSync(fd) } finally { closeSync(fd) }
  if (!readFileSync(path).equals(data)) throw new Error('备份写后核对失败，已停止保存')
}
function syncDir(path: string) {
  if (process.platform === 'win32') return
  const fd = openSync(path, 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}
function regular(path: string) {
  if (!lstatSync(path).isFile()) throw new Error('备份必须为普通文件')
  return readFileSync(path)
}

/** Only the main process selects the root, original path and version. */
export class SaveBackups {
  constructor(readonly root = join(homedir(), '.mh-save-edit', 'save-backups')) {}

  checkSource(path: string) {
    if (basename(path).toLowerCase() === 'system_backup') throw new Error('不能覆盖游戏的 system_backup')
    const full = existsSync(path) ? realpathSync(path) : join(realpathSync(dirname(path)), basename(path))
    if (within(existsSync(this.root) ? realpathSync(this.root) : resolve(this.root), full)) throw new Error('请从原存档打开，在备份管理中恢复')
  }

  directory(format: SaveFormatId, source: string) {
    this.checkSource(source)
    const parent = realpathSync(dirname(source))
    const path = join(parent, basename(source))
    const key = digest(process.platform === 'win32' ? path.toLowerCase() : path)
    const dir = resolve(this.root, format, key)
    if (within(parent, dir) || within(this.root, path)) throw new Error('备份位置不能与游戏存档目录重叠，请从原存档打开')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    if (within(parent, realpathSync(dir)) || !within(realpathSync(this.root), realpathSync(dir))) throw new Error('备份目录指向异常位置')
    return dir
  }

  versions(dir: string) {
    return readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && versionPattern.test(entry.name) && existsSync(join(dir, entry.name, metadata)))
      .map(entry => entry.name).sort().reverse()
  }

  create(format: SaveFormatId, source: string, files: Files) {
    const dir = this.directory(format, source)
    const time = Math.max(Date.now(), Number(this.versions(dir)[0]?.slice(0, 13) ?? 0) + 1)
    const version = time + '-' + randomUUID()
    const temp = join(dir, '.writing-' + version)
    const backup = join(dir, version)
    mkdirSync(temp, { mode: 0o700 })
    try {
      for (const [name, bytes] of files) {
        if (!name || basename(name) !== name || name === metadata) throw new Error('备份文件名无效')
        writeDurable(join(temp, name), bytes)
      }
      const hashes = Object.fromEntries([...files].map(([name, bytes]) => [name, digest(bytes)]))
      writeDurable(join(temp, metadata), Buffer.from(JSON.stringify({ format, version, hashes })))
      syncDir(temp)
      renameSync(temp, backup)
    } catch (error) {
      rmSync(temp, { recursive: true, force: true })
      throw error
    }
    syncDir(dir)
    return backup
  }

  read(format: SaveFormatId, source: string, version: string): Files {
    const dir = this.directory(format, source)
    if (!this.versions(dir).includes(version)) throw new Error('所选备份不存在')
    const path = join(dir, version)
    const record = JSON.parse(regular(join(path, metadata)).toString('utf8'))
    const psp = pspSaveFormat(format)
    const required = psp ? [psp.bin, 'PARAM.SFO'] : [basename(source)]
    const allowed = psp ? [...required, 'ICON0.PNG', 'PIC1.PNG'] : required
    const files: Files = new Map()
    if (record.format !== format || record.version !== version) throw new Error('备份身份不符')
    for (const name of readdirSync(path)) {
      if (name === metadata) continue
      if (!allowed.includes(name)) throw new Error('备份含额外文件，已保留原件')
      const bytes = regular(join(path, name))
      if (digest(bytes) !== record.hashes[name]) throw new Error('备份内容已改变')
      files.set(name, bytes)
    }
    if (required.some(name => !files.has(name)) || files.size !== Object.keys(record.hashes).length) throw new Error('备份不完整')
    return files
  }

  // Called only after the new save has been re-opened and verified.
  rotate(format: SaveFormatId, source: string) {
    try {
      const dir = this.directory(format, source)
      for (const id of this.versions(dir).slice(3)) {
        const files = this.read(format, source, id)
        for (const name of [...files.keys(), metadata]) unlinkSync(join(dir, id, name))
        rmdirSync(join(dir, id))
      }
      return ''
    } catch { return '。旧备份未能清理，请检查备份目录' }
  }

  legacy(format: SaveFormatId, source: string) {
    const psp = pspSaveFormat(format)
    return readdirSync(dirname(source), { withFileTypes: true }).filter(entry => {
      if (psp) return entry.isDirectory() && entry.name.startsWith('.' + psp.gameId + '-backup-') &&
        /^\.mhp(?:2g|3)-backup-\d{13}-[a-f0-9-]{36}$/.test(entry.name)
      const match = /^(.+)\.backup-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.exec(entry.name)
      return entry.isFile() && match && (match[1] === basename(source) ||
        (/^user[123]$/i.test(basename(source)) && /^user[123]$/i.test(match[1]) && ['mh3g-3ds-citra','mh4g-3ds-citra','mh3u-wiiu-cemu'].includes(format)))
    }).map(entry => entry.name).sort()
  }

  archive(format: SaveFormatId, source: string, confirmed: string[]) {
    const dir = this.directory(format, source)
    const psp = pspSaveFormat(format)
    const names = this.legacy(format, source)
    if (JSON.stringify(names) !== JSON.stringify(confirmed)) throw new Error('旧备份列表已变化，请重新确认')
    const legacyRoot = join(dir, 'legacy')
    if (existsSync(legacyRoot) && !lstatSync(legacyRoot).isDirectory()) throw new Error('旧备份归档位置异常')
    const archive = join(legacyRoot, randomUUID())
    mkdirSync(archive, { recursive: true, mode: 0o700 })
    for (const name of names) {
      const path = join(dirname(source), name)
      const target = join(archive, name)
      const files: Files = new Map()
      if (psp) {
        const listed = readdirSync(path)
        if (!listed.includes(psp.bin) || !listed.includes('PARAM.SFO') ||
            listed.some(file => ![psp.bin, 'PARAM.SFO', 'ICON0.PNG', 'PIC1.PNG'].includes(file))) throw new Error('旧备份目录内容异常，请手动核对')
        mkdirSync(target)
        for (const file of listed) files.set(file, regular(join(path, file)))
      } else files.set(name, regular(path))
      for (const [file, bytes] of files) writeDurable(join(psp ? target : archive, file), bytes)
      if (psp) syncDir(target)
      syncDir(archive)
      syncDir(legacyRoot)
      syncDir(dir)
      for (const [file, bytes] of files) {
        if (!regular(psp ? join(path, file) : path).equals(bytes)) throw new Error('旧备份已变化，已停止迁移')
      }
      for (const file of files.keys()) unlinkSync(psp ? join(path, file) : path)
      if (psp) rmdirSync(path)
    }
    return archive
  }
}
