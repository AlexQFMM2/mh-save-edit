import type { ItemIdentity, MonsterRelationTarget } from './types'

export type P3QuestSourceKind = 'native' | 'reference'
export type P3QuestSource = {
  kind: P3QuestSourceKind
  key: string
  label: string
  status: 'verified' | 'reference-only'
}
export type P3QuestCondition = {
  kind: 'always' | 'all' | 'any' | 'completed' | 'count' | 'source'
  text: string
  questKeys?: string[]
  monsterIds?: number[]
  minimum?: number
  source?: string
  children?: P3QuestCondition[]
}
export type P3QuestSupply = {
  group: number
  slot: number
  item: ItemIdentity & { nameCn: string; nameEn: string }
  quantity: number
  delivery: 'initial' | 'timed' | 'monster-count' | 'unknown'
  condition: string | null
  state: number | null
}
export type P3QuestSpawn = {
  role: 'large' | 'small' | 'extra' | 'intruder'
  variant?: number
  group: number
  slot: number
  monster: MonsterRelationTarget | null
  nativeMonsterId: number
  rawHex: string
  runtimeGuarantee: 'configured' | 'conditional' | 'unknown'
}
export type P3QuestTrainingSet = {
  ordinal: number
  participantLimit: number
  ratingSeconds: number[]
  ratingPointsRaw: number[]
  weapon: Record<string, number | string>
  armors: Record<string, number | string>[]
  items: { slot: number; itemId: number; quantity: number }[]
  charmStatus: 'native-instance-unresolved'
}
export type P3QuestData = {
  source: P3QuestSource
  nativeId: number | null
  faintDeduction: number | null
  goalJp: string
  descriptionCn: string | null
  descriptionJp: string
  failureCn: string | null
  failureJp: string
  clientCn: string | null
  clientJp: string
  monsterTextCn: string | null
  monsterTextJp: string
  textSource: 'reviewed' | 'native-jp'
  participationRestrictions: string[]
  goals: P3QuestCondition[]
  conditions: P3QuestCondition[]
  supplies: P3QuestSupply[] | null
  spawns: P3QuestSpawn[]
  training: { participantLimit: number; sets: P3QuestTrainingSet[] } | null
  notes: string[]
}
