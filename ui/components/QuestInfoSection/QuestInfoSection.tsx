import type { ItemIdentity, MonsterRelationTarget, QuestDetail } from '../../../api/catalog/types'
import { DetailSection } from '../DetailSection/DetailSection'
import { MonsterIcon } from '../MonsterIcon/MonsterIcon'
import { P2gQuestInfo } from '../P2gQuestInfo/P2gQuestInfo'
import { P3QuestTraining } from '../P3QuestTraining/P3QuestTraining'
import { P2gQuestSpawns } from '../P2gQuestSpawns/P2gQuestSpawns'
import './QuestInfoSection.css'

function p3AppearanceMonsters(quest: QuestDetail): MonsterRelationTarget[] {
  const monsters = new Map<number, MonsterRelationTarget>()
  for (const { monster } of quest.p3?.spawns ?? []) {
    if (monster) monsters.set(monster.monsterId, monster)
  }
  for (const monster of quest.monsters) monsters.set(monster.monsterId, monster)
  return [...monsters.values()]
}

// P3 detail reads both native restriction slots from text table 0 at index 901 + value.
const participationLabels = [
  '', 'HR 2 以上', 'HR 3 以上', 'HR 4 以上', 'HR 5 以上', 'HR 6 以上',
  '仅限大剑', '仅限长枪', '仅限大锤', '仅限片手剑', '仅限弩', '仅限双剑',
  '仅限太刀', '仅限铳枪', '仅限狩猎笛', '仅限弓', '仅限斩击斧',
  '不可装备防具或护石', '仅限 1 人', '最多 2 人', '最多 3 人',
]
export function QuestInfoSection({ quest, onSelectMonster, onSelectItem }: { quest: QuestDetail; onSelectMonster: (id: number) => void; onSelectItem: (item: ItemIdentity) => void }) {
  const p3 = quest.p3
  const restrictions = p3?.participationRestrictions.filter(Boolean).map(value => participationLabels[value] ?? '条件未收录') ?? []
  const appearanceMonsters = p3 ? p3AppearanceMonsters(quest) : quest.monsters
  const p3Text = p3 ? [
    { label: '委托人', translated: p3.clientCn, original: p3.clientJp },
    { label: '说明', translated: p3.descriptionCn, original: p3.descriptionJp },
    { label: '失败条件', translated: p3.failureCn, original: p3.failureJp },
    { label: '怪物', translated: p3.monsterTextCn, original: p3.monsterTextJp },
  ] : []
  const originals = p3Text.filter(field => field.original && field.translated && field.original !== field.translated)
  if (p3?.goalJp && quest.goalCn !== p3.goalJp) {
    originals.unshift({ label: '任务目标', translated: quest.goalCn, original: p3.goalJp })
  }
  const stats = [
    ['体系', quest.systemNameCn],
    ['位阶', quest.levelNameCn],
    ['类型', quest.questTypeNameCn],
    ['地图', quest.locationNameCn],
    ...(restrictions.length ? [['参加条件', restrictions.join('／')]] : []),
    ['时间', quest.timeMinutes == null ? '—' : `${quest.timeMinutes} 分钟`],
    ['契约金', quest.fee == null ? '—' : `${quest.fee} z`],
    ['报酬金', quest.reward == null ? '—' : `${quest.reward} z`],
    ...(p3 && quest.reward2 != null ? [['倒地扣款', `${quest.reward2} z`]] : []),
    ...(!p3 || quest.hrp != null ? [[quest.gameId === 'mhp2g' || p3 ? '公会点数' : 'HRP', `${quest.hrp ?? '—'}${quest.hrp2 != null ? ` / ${quest.hrp2}` : ''}`]] : []),
  ]

  return (
    <div className="quest-info-section">
      <dl className="quest-info-section__stats">
        {stats.map(([label, value]) => <div className="quest-info-section__stat" key={label}><dt className="quest-info-section__stat-label">{label}</dt><dd className="quest-info-section__stat-value">{value}</dd></div>)}
      </dl>
      {p3?.dataset === 'v1' && <p className="quest-info-section__source">当前运行资料为旧版。完整的任务条件、出场关系与活动数值需要更新任务资料。</p>}
      <DetailSection title="任务目标" className="quest-info-section__group">
        <p className="quest-info-section__text" lang={p3?.goalJp && p3.goalJp === quest.goalCn ? 'ja' : undefined}>{quest.goalCn || '未收录'}</p>
        {quest.subGoalCn && quest.subGoalCn !== '无' && <p className="quest-info-section__text">副目标：{quest.subGoalCn}</p>}
      </DetailSection>
      {quest.p3 && <>
        <DetailSection title="任务说明" className="quest-info-section__group">
          {p3Text.map(field => <p className="quest-info-section__text quest-info-section__text--multiline" key={field.label}>
            {field.label}：<span lang={!field.translated && field.original ? 'ja' : undefined}>{(field.translated || field.original) || '未收录'}</span>
          </p>)}
          {originals.length > 0 && <details className="quest-info-section__original">
            <summary>{quest.p3.source.kind === 'native' ? '日文原文' : '独立资料原文'}</summary>
            {originals.map(field => <p className="quest-info-section__text quest-info-section__text--multiline" key={field.label}>
              {field.label}：<span lang="ja">{field.original}</span>
            </p>)}
          </details>}
        </DetailSection>
        {quest.p3.training && <P3QuestTraining training={quest.p3.training} onSelectItem={onSelectItem} />}
      </>}
      {quest.p2g && <P2gQuestInfo data={quest.p2g} />}
      {quest.modifiers.length > 0 && <DetailSection title="任务状态" className="quest-info-section__group"><p className="quest-info-section__text">{quest.modifiers.map(value => value.nameCn).join('、')}</p></DetailSection>}
      <DetailSection title="出现怪物" className="quest-info-section__group">
        {p3 && appearanceMonsters.length === 0 ? <p className="quest-info-section__text">怪物关联未收录。</p> : (
          <div className="quest-info-section__monsters">
            {appearanceMonsters.map((monster, index) => (
              <button className="quest-info-section__monster" key={p3 ? monster.monsterId : `${monster.monsterId}-${index}`}
                type="button" onClick={() => onSelectMonster(monster.monsterId)}>
                <MonsterIcon path={monster.iconPath} name={monster.nameCn} /><span>{monster.nameCn}</span>
              </button>
            ))}
          </div>
        )}
      </DetailSection>
      {quest.p2g && <P2gQuestSpawns quest={quest} onSelectMonster={onSelectMonster} onSelectItem={onSelectItem} />}
    </div>
  )
}
