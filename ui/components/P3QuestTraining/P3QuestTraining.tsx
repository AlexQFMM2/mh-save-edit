import type { ItemIdentity } from '../../../api/catalog/types'
import type { P3QuestData } from '../../../api/catalog/p3QuestTypes'
import { DetailSection } from '../DetailSection/DetailSection'
import './P3QuestTraining.css'

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function P3QuestTraining({ training, onSelectItem }: {
  training: NonNullable<P3QuestData['training']>
  onSelectItem: (item: ItemIdentity) => void
}) {
  return <DetailSection title="训练配置">
    <div className="p3-quest-training">
      <p>参加人数上限：{training.participantLimit}</p>
      {training.ratingSeconds && <p>评级时间：{training.ratingSeconds.map((seconds, index) => `${['S', 'A', 'B'][index]} ${formatTime(seconds)}`).join(' ／ ')}</p>}
      {training.sets.map(set => <details key={set.ordinal} open={training.sets.length === 1}>
        <summary>配置 {set.ordinal + 1}{set.weapon.name && ` · ${set.weapon.name}`}</summary>
        <dl className="p3-quest-training__equipment">
          {set.armors.map((armor, index) => <div key={index}>
            <dt>{['头', '胸', '腕', '腰', '腿'][index]}</dt>
            <dd>{armor.name ?? '资料未确认'}</dd>
          </div>)}
        </dl>
        <ul className="p3-quest-training__items">
          {set.items?.map(({ slot, item, quantity }) => item && <li key={slot}>
            <button type="button" onClick={() => onSelectItem(item)}>{item.nameCn}</button><span> ×{quantity}</span>
          </li>)}
        </ul>
      </details>)}
    </div>
  </DetailSection>
}
