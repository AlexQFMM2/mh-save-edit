import type { P3QuestCondition, P3QuestData } from '../../../api/catalog/p3QuestTypes'
import { DetailSection } from '../DetailSection/DetailSection'
import './P3QuestConditions.css'

type Props = {
  data: P3QuestData
  onSelectQuest: (key: string) => void
  onSelectMonster: (id: number) => void
}

export function P3QuestConditions({ data, onSelectQuest, onSelectMonster }: Props) {
  function renderNode(node: P3QuestCondition, key: number) {
    const label = node.text || (node.kind === 'any' ? '满足任一分支' : '满足全部条件')
    const quests = node.questKeys?.flatMap(id => data.conditionQuests?.find(quest => quest.questKey === id) ?? []) ?? []
    const monsters = node.monsterIds?.flatMap(id => data.conditionMonsters?.find(monster => monster.monsterId === id) ?? []) ?? []
    const source = node.source === '独立资料说明' && <small className="p3-quest-conditions__source"> · 独立资料</small>
    const links = <ul className="p3-quest-conditions__links">
      {quests.map(quest => <li key={quest.questKey}><button type="button" onClick={() => onSelectQuest(quest.questKey)}>{quest.nameCn}</button></li>)}
      {monsters.map(monster => <li key={monster.monsterId}><button type="button" onClick={() => onSelectMonster(monster.monsterId)}>{monster.nameCn}</button></li>)}
    </ul>

    if (node.children?.length || quests.length || monsters.length) {
      return <details key={key} open={quests.length + monsters.length <= 8} className="p3-quest-conditions__branch">
        <summary>{label}{source}</summary>
        {node.children?.map(renderNode)}
        {(quests.length > 0 || monsters.length > 0) && links}
      </details>
    }
    return <p key={key}>{label}{source}</p>
  }

  return <DetailSection title="开放条件">
    <div className="p3-quest-conditions">
      {data.conditions.length ? data.conditions.map(renderNode) : <p>此任务的额外开放条件未收录。</p>}
    </div>
  </DetailSection>
}
