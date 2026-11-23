"""Build the local P3 quest extension from frozen private research inputs."""
import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import unicodedata
from pathlib import Path

if __package__:
    from .quest_localization import apply_localization, read_inputs, reviewed_input, sources
else:
    from quest_localization import apply_localization, read_inputs, reviewed_input, sources

SCHEMA = Path(__file__).with_name('quest_schema.sql').read_text()
CHECK_ID = 45001
URGENT = {204, 303, 402, 501, 601, 615, 10415, 10509, 10522, 10703, 10801, 10839, 10840}
TYPE_IDS = {'讨伐': 1, '討伐': 1, '采集': 2, '採集': 2, '狩猎': 4, '狩猟': 4, '连续狩猎': 5, '連続狩猟': 5, '特殊': 136}
CATEGORY_IDS = {'village': 1, 'guild': 2, 'training': 3, 'hot-spring': 4, 'drink': 5, 'event': 6, 'challenge': 7}

def digest(data):
    return hashlib.sha256(data).hexdigest()

def read_json(path):
    return json.loads(Path(path).read_text())

def clean(value):
    return str(value or '').replace('\n', ' ').strip()

def normalize(value):
    for roman, plain, digit in [('Ⅲ', 'III', '3'), ('Ⅱ', 'II', '2'), ('Ⅰ', 'I', '1')]:
        value = re.sub(r'\b' + plain + r'\b', digit, value.replace(roman, digit), flags=re.IGNORECASE)
    value = unicodedata.normalize('NFKC', clean(value)).lower()
    return ''.join(char for char in value if not (char.isspace() or unicodedata.category(char)[0] in ('P', 'S')))

def parse_info(value):
    raw = bytes.fromhex(value)
    u32 = lambda offset: int.from_bytes(raw[offset:offset + 4], 'little')
    return dict(contract=u32(4), reward=u32(8), faintDeduction=u32(12), timeMinutes=u32(16) / 1800,
                stars=int.from_bytes(raw[30:32], 'little'), mapId=raw[32], restrictions=[raw[33], raw[34]])

def parse_stars(value):
    match = re.search(r'[★☆]\s*(\d+)', clean(value))
    return int(match.group(1)) if match else None

def parse_money(value):
    values = [int(x) for x in re.findall(r'(\d+)\s*z', clean(value))]
    return values[0] if values else None

def rank_for(category, stars):
    if stars is None:
        return 'other'
    if category == 'village':
        return 'low' if stars <= 5 else 'high'
    if category == 'guild':
        return 'low' if stars <= 2 else 'high' if stars <= 5 else 'g'
    return 'other'

def level_name(category, stars):
    names = {'village': '村', 'guild': '集会浴场', 'training': '训练', 'hot-spring': '温泉', 'drink': '饮料'}
    return f"{names.get(category, '其他')} {stars}★" if stars is not None else names.get(category, '其他')

def block_cells(row):
    blocks = row.get('referenceBlock') or []
    return blocks[0].get('cells', []) if blocks else []

def source_meta(category, source_key, native):
    return {'kind': 'native' if native else 'reference', 'key': source_key,
            'label': 'P3 原生任务' if native else ('P3 活动资料' if category == 'event' else 'P3 挑战资料'),
            'status': 'verified' if native else 'reference-only'}

def all_monsters(db):
    result = []
    for monster_id, raw in db.execute('SELECT monster_id,detail_json FROM p3_monsters'):
        detail = json.loads(raw)
        result.append((monster_id, detail.get('nameJp', '')))
    return sorted(result, key=lambda item: len(item[1]), reverse=True)

def monster_ids(text, names):
    found = []
    normalized = clean(text)
    for monster_id, name in names:
        if name and name in normalized and monster_id not in found:
            found.append(monster_id)
    return found

def spawn_rows(source):
    rows = []
    for group in source.get('largeGroups', []):
        for record in group.get('records', []):
            rows.append(dict(role='large', group=group['ordinal'], slot=record['ordinal'], variant=None,
                             nativeMonsterId=record['nativeMonsterId'], rawHex=record['hex'], runtimeGuarantee='unknown'))
    for variant in source.get('smallVariants', []):
        for group in variant.get('groups', []):
            for record in group.get('records', []):
                rows.append(dict(role='small', group=group['ordinal'], slot=record['ordinal'], variant=variant['variant'],
                                 nativeMonsterId=record['nativeMonsterId'], rawHex=record['hex'], runtimeGuarantee='unknown'))
    for role, key in [('extra', 'extraRecords'), ('intruder', 'intruderRecords')]:
        for slot, record in enumerate(source.get(key, [])):
            rows.append(dict(role=role, group=0, slot=slot, variant=None,
                             nativeMonsterId=record['nativeMonsterId'], rawHex=record['hex'], runtimeGuarantee='unknown'))
    return rows

def quest_row(native, crosswalk, text_row, source_order):
    category = crosswalk['category']
    info = parse_info(text_row['infoHex'])
    cells = block_cells(crosswalk)
    quest_type = clean(cells[3]) if len(cells) > 3 else '未知'
    location = clean(cells[4]) if len(cells) > 4 else f"地图 {info['mapId']}"
    stars = info['stars'] or crosswalk['native'].get('stars')
    native_id = int(native)
    text = {entry['index']: entry['text'] for entry in text_row['texts']}
    key_status = 'urgent' if native_id in URGENT else 'key' if native_id in KEY_IDS else 'normal'
    source_key = crosswalk['sourceKey']
    return dict(questKey=f'mhp3:q{native_id}', nativeId=native_id, sourceKind='native', sourceKey=source_key,
                sourceOrder=source_order, nameJp=text.get(0, ''), goalJp=text.get(1, ''), failureJp=text.get(2, ''),
                descriptionJp=text.get(3, ''), monsterTextJp=text.get(4, ''), clientJp=text.get(5, ''),
                category=category, stars=stars, mapId=info['mapId'], location=location, questType=quest_type,
                systemKey=category, systemNameCn={'village': '村', 'guild': '集会浴场', 'training': '训练', 'hot-spring': '温泉', 'drink': '饮料'}.get(category, '其他'),
                levelId=CATEGORY_IDS.get(category, 9) * 100 + (stars or 0), levelNameCn=level_name(category, stars),
                rank=rank_for(category, stars), questTypeId=TYPE_IDS.get(quest_type, 0), timeMinutes=info['timeMinutes'],
                fee=info['contract'], reward=info['reward'], faintDeduction=info['faintDeduction'],
                restrictions=info['restrictions'], keyStatus=key_status, texts=text, isPlaceholder=0,
                source=source_meta(category, source_key, True))

def reference_row(row, source_order):
    cells = block_cells(row)
    name = row['nameJp'] or (cells[3] if len(cells) > 3 else '')
    category = row['category']
    stars = parse_stars(cells[1] if len(cells) > 1 else '')
    quest_type = clean(cells[4]) if len(cells) > 4 else '未知'
    location = clean(cells[5]) if len(cells) > 5 else '未知'
    money = clean(cells[6]) if len(cells) > 6 else ''
    goal = next((clean(block.get('cells', [None, ''])[1]) for block in row.get('referenceBlock', [])[1:] if block.get('cells', [None])[0] in ('成功条件', '达成条件')), '')
    key = f"mhp3:ref:{row['sourceKey']}"
    return dict(questKey=key, nativeId=None, sourceKind='reference', sourceKey=row['sourceKey'], sourceOrder=source_order,
                nameJp=name, goalJp=goal, failureJp='', descriptionJp='', monsterTextJp=cells[7] if len(cells) > 7 else '', clientJp='',
                category=category, stars=stars, mapId=-1, location=location, questType=quest_type, systemKey=category,
                systemNameCn='活动' if category == 'event' else '挑战', levelId=CATEGORY_IDS[category] * 100 + (stars or 0),
                levelNameCn=level_name(category, stars), rank='other', questTypeId=TYPE_IDS.get(quest_type, 0), timeMinutes=50,
                fee=parse_money(money), reward=None, faintDeduction=None, restrictions=[], keyStatus='normal', texts={}, isPlaceholder=0,
                source=source_meta(category, row['sourceKey'], False), itemCandidates=row.get('itemNameCandidates', []), cells=cells)

def run(base_file, research_root, output, localization=None):
    base_file, research_root, output = map(Path, (base_file, research_root, output))
    if output.exists():
        raise ValueError('Output must be a new directory')
    review = None
    if localization:
        inputs, input_hashes = read_inputs(research_root)
        review = reviewed_input(localization, sources(inputs), input_hashes)
    identity = read_json(research_root / 'mhp3/quest-preflight-20261111/identity-text-v2/result.json')
    crosswalk = {row['nativeId']: row for row in read_json(research_root / 'mhp3/quest-native-20261111/reference-crosswalk-v1.json')['rows']}
    references = read_json(research_root / 'mhp3/quest-native-20261111/reference-only-fields-v1.json')['rows']
    rewards = {row['nativeId']: row for row in read_json(research_root / 'mhp3/quest-native-20261111/rewards-supplies-v1/result.json')['rows']}
    spawns = {row['nativeId']: row for row in read_json(research_root / 'mhp3/quest-native-20261111/spawns-v1/result.json')['rows']}
    training = {row['nativeId']: row for row in read_json(research_root / 'mhp3/quest-native-20261111/training-contract-v1.json')['rows']}
    global KEY_IDS
    keys = read_json(research_root / 'mhp3/quest-native-20261111/key-arrays-v2/result.json')['tables']
    KEY_IDS = {value for table in keys if table['label'].endswith('-key') for group in table['lists'] if group.get('values') for value in group['values']}
    output.mkdir(parents=True)
    shutil.copyfile(base_file, output / 'mhp3.sqlite')
    db = sqlite3.connect(output / 'mhp3.sqlite')
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript(SCHEMA)
    names = all_monsters(db)
    item_rows = {row[0]: row for row in db.execute('SELECT item_id,name_cn,name_en,name_jp,is_placeholder FROM catalog_items')}
    native_rows = [quest_row(native, crosswalk[native], row, index)
                   for index, row in enumerate(identity['quests'])
                   for native in [row['nativeId']]
                   if native != CHECK_ID]
    reference_rows = [reference_row(row, len(native_rows) + index) for index, row in enumerate(references)]
    all_rows = native_rows + reference_rows
    insert_quest = db.execute
    for q in all_rows:
        if q['nativeId'] is not None and q['nativeId'] not in crosswalk:
            raise ValueError(f"Missing crosswalk for {q['nativeId']}")
        detail = dict(source=q['source'], nativeId=q['nativeId'], descriptionCn=None, descriptionJp=q['descriptionJp'],
                      failureCn=None, failureJp=q['failureJp'], clientCn=None, clientJp=q['clientJp'],
                      monsterTextCn=None, monsterTextJp=q['monsterTextJp'], textSource='native-jp',
                      participationRestrictions=q['restrictions'], goals=[{'kind':'source','text':q['goalJp'],'source':'任务目标原文'}] if q['goalJp'] else [],
                      conditions=[{'kind':'source','text':'静态开放条件资料未完整解析','source':'P3 原生条件审计'}], supplies=[], spawns=spawn_rows(spawns[q['nativeId']]) if q['nativeId'] in spawns else [], training=None, notes=[])
        if q['nativeId'] in training:
            detail['training'] = {'participantLimit': training[q['nativeId']]['participantLimit'], 'sets': training[q['nativeId']]['sets']}
        insert_quest('INSERT INTO p3_quests VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                     (q['questKey'], q['nativeId'], q['sourceKind'], q['sourceKey'], q['sourceOrder'], q['nameJp'], '', q['nameJp'],
                      '', '', q['goalJp'], q['systemKey'], q['systemNameCn'], q['levelId'], q['levelNameCn'], q['rank'], q['stars'],
                      q['questTypeId'], q['questType'], q['mapId'], q['location'], q['timeMinutes'], q['fee'], q['reward'], q['keyStatus'], q['isPlaceholder'], json.dumps(detail, ensure_ascii=False)))
        monster_text = q['monsterTextJp']
        for slot, monster_id in enumerate(monster_ids(monster_text, names)):
            raw = {'text': monster_text, 'source': q['sourceKey']}
            db.execute('INSERT INTO p3_quest_targets VALUES(NULL,?,?,?,?,?,?,?)', (q['questKey'], monster_id, 'target', 0, slot, q['sourceKey'], json.dumps(raw, ensure_ascii=False)))
        item_terms = []
        if q['sourceKind'] == 'native':
            native_reward = rewards.get(q['nativeId'], {})
            for group in native_reward.get('rewardGroups', []):
                draw = 'fixed-first' if group['flag'] == 32768 and group['ordinal'] == 0 else 'conditional' if group['flag'] >= 248 else 'random'
                for entry in group['entries']:
                    if entry['itemId'] not in item_rows:
                        raise ValueError(f"Missing reward item endpoint {q['nativeId']}:{entry['itemId']}")
                    db.execute('INSERT INTO p3_quest_items VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)', (q['questKey'], entry['itemId'], 'reward', f"{group['ordinal']}:{group['flag']}", entry['ordinal'], None, entry['quantity'], entry['weight'], draw, None, 'mhp3-native-reward'))
                    item_terms.extend(('reward', value) for value in item_rows[entry['itemId']][1:4] if value)
            for group in native_reward.get('supplyGroups', []):
                for entry in group['entries']:
                    if entry['itemId'] not in item_rows:
                        raise ValueError(f"Missing supply item endpoint {q['nativeId']}:{entry['itemId']}")
                    db.execute('INSERT INTO p3_quest_items VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)', (q['questKey'], entry['itemId'], 'supply', str(group['ordinal']), group['ordinal'], entry['slot'], entry['quantity'], None, 'initial' if group['index'] == 0 else 'unknown', None, 'mhp3-native-supply'))
                    item_terms.extend(('supply', value) for value in item_rows[entry['itemId']][1:4] if value)
        else:
            for ordinal, item in enumerate(q.get('itemCandidates', [])):
                item_id = item.get('itemId')
                if item_id not in item_rows:
                    raise ValueError(f"Missing reference item endpoint {q['sourceKey']}:{item_id}")
                db.execute('INSERT INTO p3_quest_items VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)', (q['questKey'], item_id, 'reward', 'reference', ordinal, None, item.get('quantity'), None, 'reference', None, q['sourceKey']))
                item_terms.extend(('reward', value) for value in item_rows[item_id][1:4] if value)
        for kind, value in [('name', q['nameJp']), ('goal', q['goalJp']), ('monster', q['monsterTextJp']), ('map', q['location']), ('type', q['questType']), ('id', q['questKey']), ('id', str(q['nativeId'] or '')), *item_terms]:
            if value:
                db.execute('INSERT INTO p3_quest_search_terms VALUES(NULL,?,?,?,?)', (q['questKey'], kind, clean(value), normalize(value)))
    version_inputs = {'identity': identity['schema'], 'crosswalk': len(crosswalk), 'references': len(references), 'rewards': len(rewards)}
    if review is not None:
        apply_localization(db, review, normalize)
        version_inputs['localization'] = digest(Path(localization).read_bytes())
    version = digest(json.dumps(version_inputs, sort_keys=True).encode())
    db.execute("INSERT OR REPLACE INTO meta VALUES('quest_schema','mhp3-quests-v1')")
    db.execute("INSERT OR REPLACE INTO meta VALUES('quest_data_version',?)", (version,))
    db.commit()
    if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or db.execute('PRAGMA foreign_key_check').fetchall():
        raise ValueError('SQLite integrity check failed')
    counts = {key: db.execute(sql).fetchone()[0] for key, sql in {
        'quests': 'SELECT count(*) FROM p3_quests', 'native': "SELECT count(*) FROM p3_quests WHERE source_kind='native'",
        'reference': "SELECT count(*) FROM p3_quests WHERE source_kind='reference'", 'rewards': "SELECT count(*) FROM p3_quest_items WHERE item_kind='reward'",
        'supplies': "SELECT count(*) FROM p3_quest_items WHERE item_kind='supply'", 'targets': 'SELECT count(*) FROM p3_quest_targets'
    }.items()}
    db.close()
    report = {'schema': 'mhp3-quests-v1', 'baseSha256': digest(base_file.read_bytes()), 'databaseSha256': digest((output / 'mhp3.sqlite').read_bytes()), 'counts': counts}
    if review is not None:
        report['localizationSha256'] = version_inputs['localization']
    (output / 'audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    (output / 'manifest.json').write_text(json.dumps({'status': 'success', **report}, ensure_ascii=False, indent=2) + '\n')
    return report

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base_file')
    parser.add_argument('research_root')
    parser.add_argument('output')
    parser.add_argument('--localization')
    args = parser.parse_args()
    output = Path(args.output)
    existed = output.exists()
    try:
        result = run(args.base_file, args.research_root, args.output, args.localization)
    except Exception as error:
        if not existed and output.is_dir() and not (output / 'manifest.json').exists():
            (output / 'FAILED.txt').write_text(f'{error}\n', encoding='utf-8')
        raise
    print(json.dumps(result, ensure_ascii=False, indent=2))
