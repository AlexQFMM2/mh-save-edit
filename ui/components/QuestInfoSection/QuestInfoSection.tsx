import type { ItemIdentity, QuestDetail } from '../../../api/catalog/types'
import { DetailSection } from '../DetailSection/DetailSection'
import { MonsterIcon } from '../MonsterIcon/MonsterIcon'
import { P2gQuestInfo } from '../P2gQuestInfo/P2gQuestInfo'
import { P2gQuestSpawns } from '../P2gQuestSpawns/P2gQuestSpawns'
import './QuestInfoSection.css'

export function QuestInfoSection({ quest, onSelectMonster, onSelectItem }: { quest: QuestDetail; onSelectMonster: (id: number) => void; onSelectItem: (item: ItemIdentity) => void }) {
  const stats = [
    ['体系', quest.systemNameCn],
    ['位阶', quest.levelNameCn],
    ['类型', quest.questTypeNameCn],
    ['地图', quest.locationNameCn],
    ['时间', quest.timeMinutes == null ? '—' : `${quest.timeMinutes} 分钟`],
    ['契约金', quest.fee == null ? '—' : `${quest.fee} z`],
    ['报酬金', quest.reward == null ? '—' : `${quest.reward} z`],
    [quest.gameId === 'mhp2g' ? '公会点数' : 'HRP', `${quest.hrp ?? '—'}${quest.hrp2 != null ? ` / ${quest.hrp2}` : ''}`],
  ]

  return (
    <div className="quest-info-section">
      <dl className="quest-info-section__stats">
        {stats.map(([label, value]) => <div className="quest-info-section__stat" key={label}><dt className="quest-info-section__stat-label">{label}</dt><dd className="quest-info-section__stat-value">{value}</dd></div>)}
      </dl>
      <DetailSection title="任务目标" className="quest-info-section__group">
        <p className="quest-info-section__text">{quest.goalCn || '未收录'}</p>
        {quest.subGoalCn && quest.subGoalCn !== '无' && <p className="quest-info-section__text">副目标：{quest.subGoalCn}</p>}
      </DetailSection>
      {quest.p3 && <>
        <DetailSection title="任务说明" className="quest-info-section__group">
          {quest.p3.clientJp && <p className="quest-info-section__text">委托人：{quest.p3.clientJp}</p>}
          {quest.p3.descriptionJp && <p className="quest-info-section__text" lang="ja">{quest.p3.descriptionJp}</p>}
          {quest.p3.failureJp && <p className="quest-info-section__text">失败条件：{quest.p3.failureJp}</p>}
          <p className="quest-info-section__source">{quest.p3.textSource === 'reviewed' ? '中文已审阅' : '中文未审阅，显示本作日文原文'}</p>
        </DetailSection>
        {quest.p3.spawns.length > 0 && <DetailSection title="出场配置" className="quest-info-section__group"><div className="quest-info-section__monsters">{quest.p3.spawns.map((spawn, index) => <span key={`${spawn.role}-${spawn.variant ?? 'default'}-${spawn.group}-${spawn.slot}-${index}`} className="quest-info-section__monster"><span>{spawn.monster?.nameCn ?? `原生怪物 ${spawn.nativeMonsterId}`}</span><small>{spawn.role}{spawn.variant == null ? '' : ` · 变体 ${spawn.variant}`} · {spawn.runtimeGuarantee}</small></span>)}</div><p className="quest-info-section__source">配置顺序来自原生任务资料，完整运行时出现状态和个体倍率仍未收录。</p></DetailSection>}
        {quest.p3.training && <DetailSection title="训练配置" className="quest-info-section__group"><p className="quest-info-section__text">参加人数上限：{quest.p3.training.participantLimit}</p><p className="quest-info-section__source">训练装备和评级字段已收录，护石特殊实例语义未收录。</p></DetailSection>}
      </>}
      {quest.p2g && <P2gQuestInfo data={quest.p2g} />}
      {quest.modifiers.length > 0 && <DetailSection title="任务状态" className="quest-info-section__group"><p className="quest-info-section__text">{quest.modifiers.map(value => value.nameCn).join('、')}</p></DetailSection>}
      <DetailSection title="出现怪物" className="quest-info-section__group">
        <div className="quest-info-section__monsters">
          {quest.monsters.map(monster => <button className="quest-info-section__monster" key={`${monster.monsterId}-${monster.slot}-${monster.sourceKind}`} type="button" onClick={() => onSelectMonster(monster.monsterId)}><MonsterIcon path={monster.iconPath} name={monster.nameCn} /><span>{monster.nameCn}</span></button>)}
        </div>
      </DetailSection>
      {quest.p2g && <P2gQuestSpawns quest={quest} onSelectMonster={onSelectMonster} onSelectItem={onSelectItem} />}
    </div>
  )
}
