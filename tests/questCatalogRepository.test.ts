import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { HunterArtCatalogRepository, QuestCatalogRepository } from '../api/catalog/questRepository'
import type { GameId } from '../api/core/loadout'

const databases:Database.Database[]=[]
function repositories(gameId:GameId){const db=new Database(new URL(`../data/${gameId}.sqlite`,import.meta.url).pathname,{readonly:true,fileMustExist:true});databases.push(db);return{quests:new QuestCatalogRepository(db),arts:new HunterArtCatalogRepository(db)}}
afterEach(()=>databases.splice(0).forEach(db=>db.close()))
describe('quest and Hunter Art catalogs',()=>{
  it.each([
    [135, 'mhgu:q0020005', 'dex:482', '集 4★', 56, true],
    [159, 'mhgu:q0020003', 'dex:99', '村 4★', 81, false],
  ] as const)('links art %i to its Arena quest, prerequisite, target and reverse searches', (hunterArtId, questKey, before, level, monsterId, rankAReported) => {
    const { quests, arts } = repositories('mhgu')
    const gameId = 'mhgu'
    const art = arts.getHunterArt({ gameId, hunterArtId })!
    const arena = quests.getQuest({ gameId, questKey })!
    expect(art.unlocks).toMatchObject([{ kind: 'quest', evidenceStatus: 'wiki_only', condition: {
      kind: 'quest', questKey, nameCn: arena.nameCn, arena: { prerequisite: { questKey: before, levelNameCn: level }, rankAReported },
    } }])
    expect(art.quests.map(q => q.questKey)).toEqual([questKey])
    expect(arena).toMatchObject({ systemKey: 'arena', availability: 'common', dexId: null, monsters: [{ monsterId }] })
    expect(arena.relations).toMatchObject([{ direction: 'prerequisite', quest: { questKey: before, levelNameCn: level } }])
    expect(arena.specialRewards).toMatchObject([{ hunterArt: { hunterArtId }, evidenceStatus: 'wiki_only' }])
    const parent = quests.getQuest({ gameId, questKey: before })!
    expect(parent.relations.some(r => r.direction === 'unlocks' && r.quest.questKey === questKey)).toBe(true)
    expect(parent.specialRewards.some(r => r.nameEn.includes(arena.nameEn))).toBe(false)
    for (const query of [arena.nameCn, arena.nameJp, arena.nameEn]) {
      expect(arts.searchHunterArts({ gameId, query, unlockKind: 'quest' }).map(a => a.hunterArtId)).toContain(hunterArtId)
    }
    for (const query of [art.nameCn, art.nameJp, art.nameEn, parent.nameCn]) {
      expect(quests.searchQuests({ gameId, query, system: 'arena' }).items.map(q => q.questKey)).toEqual([questKey])
    }
  })
  it.each([['mh3g',364],['mh4g',572],['mhgu',1358]] as const)('returns the audited %s quest count',(gameId,total)=>{expect(repositories(gameId).quests.searchQuests({gameId,pageSize:1}).total).toBe(total)})
  it('filters key quests and returns grouped rewards',()=>{const repo=repositories('mh3g').quests;const result=repo.searchQuests({gameId:'mh3g',keyStatus:'key',pageSize:10});expect(result.items.length).toBeGreaterThan(0);expect(result.items.every(row=>row.keyStatus==='key')).toBe(true);expect(repo.getQuest(result.items[0])?.rewards.length).toBeGreaterThan(0)})
  it('finds the Moonbreaker II unlock quest with normalized aliases',()=>{const repo=repositories('mhgu').quests;for(const query of ['碎月斩Ⅱ','碎月斩2','Moonbreaker II','ムーンブレイクⅡ','狩技：碎月斩Ⅱ']){const result=repo.searchQuests({gameId:'mhgu',query});expect(result.items.some(row=>row.questKey==='dex:783'),query).toBe(true);expect(result.items.find(row=>row.questKey==='dex:783')?.match?.reason).toContain('解锁狩技')}})
  it('exposes 178 visible Hunter Arts and hides 13 placeholders',()=>{const repo=repositories('mhgu').arts;expect(repo.searchHunterArts({gameId:'mhgu'})).toHaveLength(178);expect(repo.searchHunterArts({gameId:'mhgu',includePlaceholders:true})).toHaveLength(191)})
  it('searches Hunter Arts in three languages and by ID, then resolves structured unlocks',()=>{const repo=repositories('mhgu').arts;for(const query of ['碎月斩Ⅱ','碎月斩2','Moonbreaker II','ムーンブレイクⅡ','21','0x15'])expect(repo.searchHunterArts({gameId:'mhgu',query}).map(row=>row.hunterArtId),query).toContain(21);expect(repo.searchHunterArts({gameId:'mhgu',query:'碎月斩Ⅱ'}).find(row=>row.hunterArtId===21)?.match?.reason).toContain('狩技名称');expect(repo.searchHunterArts({gameId:'mhgu',query:'就让你狩猎将军镰蟹好了'}).find(row=>row.hunterArtId===21)?.match?.reason).toContain('解锁任务');const detail=repo.getHunterArt({gameId:'mhgu',hunterArtId:21});expect(detail?.unlocks).toHaveLength(1);expect(detail?.quests.some(quest=>quest.questKey==='dex:783')).toBe(true)})
  it('filters Hunter Arts by weapon, level and structured unlock method',()=>{const repo=repositories('mhgu').arts;const all=repo.searchHunterArts({gameId:'mhgu'});const sample=all.find(row=>row.level===2);expect(sample).toBeTruthy();const filtered=repo.searchHunterArts({gameId:'mhgu',weaponTypeId:sample!.weaponTypeId,level:2});expect(filtered.length).toBeGreaterThan(0);expect(filtered.every(row=>row.weaponTypeId===sample!.weaponTypeId&&row.level===2)).toBe(true);expect(repo.searchHunterArts({gameId:'mhgu',unlockKind:'monster'}).map(row=>row.hunterArtId)).toEqual([150,180]);expect(repo.getHunterArt({gameId:'mhgu',hunterArtId:150})?.unlocks[0].condition).toMatchObject({kind:'huntMonster',nameCn:'恐暴龙'})})
  it('targets a requested quest or Hunter Art independently of active filters',()=>{const{quests,arts}=repositories('mhgu');expect(quests.searchQuests({gameId:'mhgu',targetQuestKey:'dex:783',keyStatus:'urgent'}).items.map(row=>row.questKey)).toEqual(['dex:783']);expect(arts.searchHunterArts({gameId:'mhgu',targetHunterArtId:21,weaponTypeId:14}).map(row=>row.hunterArtId)).toEqual([21])})
})
