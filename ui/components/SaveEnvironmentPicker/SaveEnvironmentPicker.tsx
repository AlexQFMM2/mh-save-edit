import { FolderOpen } from 'lucide-react'
import { useState } from 'react'
import { SAVE_ENVIRONMENTS } from '../../../api/save/types'
import type { SaveGameId as GameId } from '../../../api/save/types'
import { CemuLogo } from '../CemuLogo/CemuLogo'
import { assetUrl } from '../../lib/assetUrl'
import './SaveEnvironmentPicker.css'

export function SaveEnvironmentPicker({ gameId, busy, error, onOpen }: { gameId: GameId; busy: boolean; error?: string | null; onOpen(formatId: (typeof SAVE_ENVIRONMENTS)[number]['formatId']): void }) {
  const values = SAVE_ENVIRONMENTS.filter(value => value.contentGameId === gameId)
  const [selected, setSelected] = useState<(typeof SAVE_ENVIRONMENTS)[number]['formatId'] | null>(null)
  // Save formats expose both a console platform (3ds/wiiu/switch/psp) and the
  // emulator that has the shared home-page badge (citra/cemu/yuzu/ppsspp). Use the
  // emulator here so this picker resolves the exact same assets as the home
  // page instead of requesting nonexistent home/3ds.png or home/switch.png.
  const platformIcon = (emulator: (typeof SAVE_ENVIRONMENTS)[number]['emulator']) => emulator === 'cemu' ? <CemuLogo /> : <img src={assetUrl(`home/${emulator}.${emulator === 'ppsspp' ? 'svg' : 'png'}`)} alt="" />
  return <section className="save-environment-picker" aria-labelledby="save-environment-title"><header><p>存档修改</p><h1 id="save-environment-title">选择存档环境</h1><span>环境决定字节序、加密方式和存档结构。先确认环境，再选择对应的存档文件。</span></header><div className="save-environment-picker__grid">{values.map(value => <article className={selected === value.formatId ? 'is-selected' : ''} key={value.formatId}><input id={`save-environment-${value.formatId}`} type="radio" name="save-environment" checked={selected === value.formatId} onChange={() => setSelected(value.formatId)} disabled={busy} /><label htmlFor={`save-environment-${value.formatId}`}><span className="save-environment-picker__icon">{platformIcon(value.emulator)}</span><span className="save-environment-picker__copy"><strong>{value.title}</strong><small>{value.description}</small><em>{value.platform.toUpperCase()} · {value.emulator}</em></span></label></article>)}</div>{error && <p className="save-environment-picker__error" role="alert">{error}</p>}<div className="save-environment-picker__actions"><span>{selected ? values.find(value => value.formatId === selected)?.title : '尚未选择环境'}</span><button type="button" onClick={() => selected && onOpen(selected)} disabled={busy || !selected}><FolderOpen aria-hidden="true" />选择文件并读取</button></div><aside><strong>安全说明</strong><span>请先关闭游戏。点击“保存”才会写回，覆盖前自动备份到应用数据目录，保留最近三份。{(gameId === 'mhp2g' || gameId === 'mhp3') && 'PSP 存档同时保存 BIN 与 SFO，中断保存会在下次读取时恢复。'}</span></aside></section>
}
