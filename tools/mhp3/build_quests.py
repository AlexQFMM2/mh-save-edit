"""Build the local P3 quest extension from frozen private research inputs."""
import argparse
import hashlib
import json
import re
import shutil
import sqlite3
import unicodedata
from pathlib import Path
from collections import defaultdict

if __package__:
    from .quest_fields import (QUEST_SCHEMA, QUEST_TABLES, condition, condition_edges, condition_tree, native_goal_monsters,
                               quest_rank, reference_monsters_by_quest, reference_numbers, reward_draw, supply_deliveries)
    from .quest_localization import apply_localization, read_inputs, reviewed_input, sources
else:
    from quest_fields import (QUEST_SCHEMA, QUEST_TABLES, condition, condition_edges, condition_tree, native_goal_monsters,
                              quest_rank, reference_monsters_by_quest, reference_numbers, reward_draw, supply_deliveries)
    from quest_localization import apply_localization, read_inputs, reviewed_input, sources

SCHEMA = Path(__file__).with_name('quest_schema.sql').read_text()
CHECK_ID = 45001
URGENT = {204, 303, 402, 501, 601, 615, 10415, 10509, 10522, 10703, 10801, 10839, 10840}
TYPE_IDS = {'讨伐': 1, '討伐': 1, '采集': 2, '採集': 2, '狩猎': 4, '狩猟': 4, '连续狩猎': 5, '連続狩猟': 5, '特殊': 136, '演習': 137, 'チャレンジ': 138}
CATEGORY_IDS = {'village': 1, 'guild': 2, 'training': 3, 'hot-spring': 4, 'drink': 5, 'event': 6, 'challenge': 7}

def digest(data):
    return hashlib.sha256(data).hexdigest()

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

def level_name(category, stars):
    names = {'village': '村', 'guild': '集会浴场', 'training': '训练', 'hot-spring': '温泉', 'drink': '饮料', 'event': '活动', 'challenge': '挑战'}
    return f"{names.get(category, '其他')} {stars}★" if stars is not None else names.get(category, '其他')

def block_cells(row):
    blocks = row.get('referenceBlock') or []
    return blocks[0].get('cells', []) if blocks else []

def source_meta(category, source_key, native):
    return {'kind': 'native' if native else 'reference', 'key': source_key,
            'label': 'P3 原生任务' if native else ('P3 活动资料' if category == 'event' else 'P3 挑战资料'),
            'status': 'verified' if native else 'reference-only'}

def reference_monster_ids(text, names):
    return [ids[0] for name in dict.fromkeys(text.splitlines())
            if len(ids := names.get(clean(name), [])) == 1]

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

def quest_row(native, crosswalk, text_row, source_order, key_ids, display_fields):
    category = crosswalk['category']
    info = parse_info(text_row['infoHex'])
    quest_type = clean(display_fields['type']['original']) or '未知'
    location = clean(display_fields['map']['original']) or f"地图 {info['mapId']}"
    stars = info['stars'] or crosswalk['native'].get('stars')
    native_id = int(native)
    text = {entry['index']: entry['text'] for entry in text_row['texts']}
    key_status = 'urgent' if native_id in URGENT else 'key' if native_id in key_ids else 'normal'
    source_key = crosswalk['sourceKey']
    return dict(questKey=f'mhp3:q{native_id}', nativeId=native_id, sourceKind='native', sourceKey=source_key,
                sourceOrder=source_order, nameJp=text.get(0, ''), goalJp=text.get(1, ''), failureJp=text.get(2, ''),
                descriptionJp=text.get(3, ''), monsterTextJp=text.get(4, ''), clientJp=text.get(5, ''),
                category=category, stars=stars, mapId=info['mapId'], location=location, questType=quest_type,
                systemKey=category, systemNameCn={'village': '村', 'guild': '集会浴场', 'training': '训练', 'hot-spring': '温泉', 'drink': '饮料'}.get(category, '其他'),
                levelId=CATEGORY_IDS.get(category, 9) * 100 + (stars or 0), levelNameCn=level_name(category, stars),
                rank=quest_rank(category, stars), questTypeId=TYPE_IDS.get(quest_type, 0), timeMinutes=info['timeMinutes'],
                fee=info['contract'], reward=info['reward'], faintDeduction=info['faintDeduction'],
                restrictions=info['restrictions'], keyStatus=key_status, targets=native_goal_monsters(text_row['infoHex']), isPlaceholder=0,
                source=source_meta(category, source_key, True))

def reference_row(row, source_order, display_fields):
    cells = block_cells(row)
    category = row['category']
    event = category == 'event'
    stars = parse_stars(cells[1 if event else 0])
    rank = 'high' if event and '上位' in cells[1] else 'low' if event and '下位' in cells[1] else 'other'
    fields = {key: field['original'] for key, field in display_fields.items()}
    numbers = reference_numbers(cells[6 if event else 5])
    points = clean(cells[8 if event else 7])
    return dict(questKey=f"mhp3:ref:{row['sourceKey']}", nativeId=None, sourceKind='reference', sourceKey=row['sourceKey'],
                sourceOrder=source_order, nameJp=fields['name'], goalJp=fields['goal'], failureJp=fields['failure'],
                descriptionJp=fields['description'], monsterTextJp=fields['monsters'], clientJp=fields['client'],
                category=category, stars=stars, mapId=-1, location=clean(fields['map']), questType=clean(fields['type']),
                systemKey=category, systemNameCn='活动' if event else '挑战',
                levelId=CATEGORY_IDS[category] * 100 + (stars or 0), levelNameCn=level_name(category, stars),
                rank=rank, questTypeId=TYPE_IDS.get(clean(fields['type']), 0), **numbers,
                points=int(points) if points.isdigit() else None, faintDeduction=None, restrictions=[], keyStatus='normal',
                isPlaceholder=0, source=source_meta(category, row['sourceKey'], False),
                itemCandidates=row.get('itemNameCandidates', []))

def run(base_file, research_root, output, localization=None):
    base_file, research_root, output = map(Path, (base_file, research_root, output))
    if output.exists():
        raise ValueError('Output must be a new directory')
    inputs, input_hashes = read_inputs(research_root, require_terminology=localization is not None)
    display_fields = sources(inputs)
    review = reviewed_input(localization, display_fields, input_hashes) if localization else None
    native_root = research_root / 'mhp3/quest-native-20261111'
    def frozen(name):
        path = native_root / name
        payload = path.read_bytes()
        input_hashes[name] = digest(payload)
        return json.loads(payload)
    identity = inputs['native']
    crosswalk = {row['nativeId']: row for row in inputs['crosswalk']['rows']}
    references = inputs['reference']['rows']
    rewards = {row['nativeId']: row for row in frozen('rewards-supplies-v1/result.json')['rows']}
    spawns = {row['nativeId']: row for row in frozen('spawns-v1/result.json')['rows']}
    training = {row['nativeId']: row for row in frozen('training-contract-v1.json')['rows']}
    special = frozen('special-conditions-contract-v1.json')
    conditions = {row['nativeId']: [condition_tree(row['rule'])]
                  for category in ('hotSpring', 'drink', 'training') for row in special[category]}
    reference_appearances = reference_monsters_by_quest(frozen('appearance-crosswalk-v1.json')['rows'])
    keys = frozen('key-arrays-v2/result.json')['tables']
    key_groups = {table['label']: [group.get('values') or [] for group in table['lists']]
                  for table in keys if table['label'].endswith('-key')}
    # The original key lists are bound to the urgent insertion routes;
    # the independent task pages explicitly identify the preceding level.
    for category, transitions in {
        'village-key': {204: 1, 303: 2, 402: 3, 501: 4, 601: 5, 615: 6},
        'guild-key': {10415: 3, 10509: 4, 10522: 5, 10703: 6, 10801: 7, 10839: 8},
    }.items():
        for urgent, previous_level in transitions.items():
            conditions[urgent] = [condition('all', '完成该等级的全部关键任务',
                                           questKeys=[f'mhp3:q{v}' for v in key_groups[category][previous_level - 1]])]
    conditions[10840] = [condition('all', '完成以下任务', '独立资料说明', questKeys=['mhp3:q10839'])]
    key_ids = {value for table in keys if table['label'].endswith('-key') for group in table['lists']
               for value in group.get('values') or ()}
    output.mkdir(parents=True)
    shutil.copyfile(base_file, output / 'mhp3.sqlite')
    db = sqlite3.connect(output / 'mhp3.sqlite')
    db.execute('PRAGMA foreign_keys=ON')
    installed_schema = db.execute("SELECT value FROM meta WHERE key='quest_schema'").fetchone()
    if installed_schema and installed_schema[0] not in ('mhp3-quests-v1', QUEST_SCHEMA):
        raise ValueError(f"Unsupported base quest schema: {installed_schema[0]}")
    if installed_schema:
        for table in QUEST_TABLES:
            db.execute(f'DROP TABLE IF EXISTS {table}')
    db.executescript(SCHEMA)
    monsters = {monster_id: json.loads(raw) for monster_id, raw in db.execute('SELECT monster_id,detail_json FROM p3_monsters')}
    names = {}
    for monster_id, data in monsters.items():
        names.setdefault(data['nameJp'], []).append(monster_id)
    item_rows = {row[0]: row for row in db.execute('SELECT item_id,name_cn,name_en,name_jp,is_placeholder FROM catalog_items')}
    native_rows = [quest_row(native, crosswalk[native], row, index, key_ids, display_fields[f'mhp3:q{native}'])
                   for index, row in enumerate(identity['quests'])
                   for native in [row['nativeId']]
                   if native != CHECK_ID]
    reference_rows = [reference_row(row, len(native_rows) + index, display_fields[f"mhp3:ref:{row['sourceKey']}"])
                      for index, row in enumerate(references)]
    native_locations = defaultdict(set)
    reference_filters = {}
    for row in native_rows:
        native_locations[row['location']].add(row['mapId'])
    for row in reference_rows:
        name = row['location']
        if not name:
            continue
        matching = native_locations[name]
        if len(matching) == 1:
            row['mapId'] = next(iter(matching))
        else:
            # A display filter for a named reference map with no unambiguous native identity.
            key = 1000 + int(digest(name.encode())[:4], 16) % 64536
            if reference_filters.setdefault(key, name) != name:
                raise ValueError(f'Reference map filter collision: {name}')
            row['mapId'] = key
    all_rows = native_rows + reference_rows
    insert_quest = db.execute
    for q in all_rows:
        native_id = q['nativeId']
        related_conditions = conditions.get(native_id, [])
        spawn_config = spawn_rows(spawns[native_id]) if native_id in spawns else []
        detail = dict(source=q['source'], nativeId=native_id, descriptionCn=None, descriptionJp=q['descriptionJp'],
                      failureCn=None, failureJp=q['failureJp'], clientCn=None, clientJp=q['clientJp'],
                      monsterTextCn=None, monsterTextJp=q['monsterTextJp'], textSource='native-jp',
                      faintDeduction=q['faintDeduction'], points=q.get('points'),
                      participationRestrictions=q['restrictions'],
                      goals=[{'kind':'source','text':q['goalJp'],'source':'任务目标原文'}] if q['goalJp'] else [],
                      conditions=related_conditions, supplies=[], spawns=spawn_config, training=None, notes=[])
        if native_id in training:
            config = training[native_id]
            loadouts = []
            for entry in config['sets']:
                def equipment(record):
                    return {field: record[field] for field in ('nativeType', 'nativeId')}
                loadouts.append({'ordinal': entry['ordinal'], 'weapon': equipment(entry['weapon']),
                                 'armors': [equipment(armor) for armor in entry['armors']],
                                 'items': [item for item in entry['inventory'] if item['itemId'] != 0]})
            detail['training'] = {'participantLimit': config['participantLimit'],
                                  'ratingSeconds': config['ratingSeconds'], 'sets': loadouts}
        insert_quest('INSERT INTO p3_quests VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                     (q['questKey'], native_id, q['sourceKind'], q['sourceKey'], q['sourceOrder'], q['nameJp'], '', q['nameJp'],
                      '', '', q['goalJp'], q['systemKey'], q['systemNameCn'], q['levelId'], q['levelNameCn'], q['rank'], q['stars'],
                      q['questTypeId'], q['questType'], q['mapId'], q['location'], q['timeMinutes'], q['fee'], q['reward'], q['keyStatus'], q['isPlaceholder'], json.dumps(detail, ensure_ascii=False)))
        relations = {}
        def add_monster(monster_id, role, group, slot, raw):
            if monster_id in monsters:
                relations.setdefault((monster_id, role), (group, slot, raw))
        if native_id is not None:
            for slot, monster_id in enumerate(q['targets']):
                if monster_id not in monsters:
                    raise ValueError(f"Missing native target monster: {native_id}:{monster_id}")
                add_monster(monster_id, 'target', 0, slot, {})
            for spawn in spawn_config:
                add_monster(spawn['nativeMonsterId'], spawn['role'], spawn['group'], spawn['slot'], {'variant': spawn['variant']})
        else:
            linked = set(reference_monster_ids(q['monsterTextJp'], names)) | reference_appearances.get(q['sourceKey'], set())
            for slot, monster_id in enumerate(sorted(linked)):
                add_monster(monster_id, 'reference-appearance', 0, slot, {})
        for (monster_id, role), (group, slot, raw) in relations.items():
            db.execute('INSERT INTO p3_quest_targets VALUES(NULL,?,?,?,?,?,?,?)',
                       (q['questKey'], monster_id, role, group, slot, q['sourceKey'], json.dumps(raw)))
        item_terms = []
        if q['sourceKind'] == 'native':
            native_reward = rewards.get(q['nativeId'], {})
            for group in native_reward.get('rewardGroups', []):
                for entry in group['entries']:
                    draw, condition_text = reward_draw(group['flag'], entry['ordinal'])
                    if entry['itemId'] not in item_rows:
                        raise ValueError(f"Missing reward item endpoint {q['nativeId']}:{entry['itemId']}")
                    db.execute('INSERT INTO p3_quest_items VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)', (q['questKey'], entry['itemId'], 'reward', f"{group['ordinal']}:{group['flag']}", entry['ordinal'], None, entry['quantity'], entry['weight'], draw, condition_text, 'mhp3-native-reward'))
                    item_terms.extend(('reward', value) for value in item_rows[entry['itemId']][1:4] if value)
            deliveries = supply_deliveries(native_reward['headerHex'])
            for group in native_reward['supplyGroups']:
                delivery, condition_text = deliveries.get(group['index'], ('unknown', None))
                for entry in group['entries']:
                    if entry['itemId'] not in item_rows:
                        raise ValueError(f"Missing supply item endpoint {q['nativeId']}:{entry['itemId']}")
                    db.execute('INSERT INTO p3_quest_items VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)', (q['questKey'], entry['itemId'], 'supply', str(group['ordinal']), group['ordinal'], entry['slot'], entry['quantity'], None, delivery, condition_text, 'mhp3-native-supply'))
                    item_terms.extend(('supply', value) for value in item_rows[entry['itemId']][1:4] if value)
        else:
            for ordinal, item in enumerate(q.get('itemCandidates', [])):
                item_id = item.get('itemId')
                if item_id not in item_rows:
                    raise ValueError(f"Missing reference item endpoint {q['sourceKey']}:{item_id}")
                db.execute('INSERT INTO p3_quest_items VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?)', (q['questKey'], item_id, 'reward', 'reference', ordinal, None, item.get('quantity'), None, 'reference', None, q['sourceKey']))
                item_terms.extend(('reward', value) for value in item_rows[item_id][1:4] if value)
        for monster_id in dict.fromkeys(monster_id for monster_id, _ in relations):
            item_terms.extend(('monster', monsters[monster_id][field]) for field in ('nameCn', 'nameJp', 'nameEn') if monsters[monster_id].get(field))
        for kind, value in dict.fromkeys([('name', q['nameJp']), ('goal', q['goalJp']), ('monster', q['monsterTextJp']),
                ('map', q['location']), ('type', q['questType']), ('id', q['questKey']), ('id', str(native_id or '')), *item_terms]):
            if value:
                db.execute('INSERT INTO p3_quest_search_terms VALUES(NULL,?,?,?,?)', (q['questKey'], kind, clean(value), normalize(value)))
    db.executemany('INSERT INTO p3_quest_dependencies VALUES (?,?)',
                   ((f'mhp3:q{native_id}', key) for native_id, nodes in conditions.items()
                    for key in dict.fromkeys(condition_edges(nodes))))
    version_inputs = {'schema': QUEST_SCHEMA, 'sources': input_hashes,
                      'builder': {name: digest(Path(__file__).with_name(name).read_bytes())
                                  for name in ('build_quests.py', 'quest_fields.py', 'quest_schema.sql', 'quest_localization.py')}}
    if review is not None:
        apply_localization(db, review, normalize)
        version_inputs['localization'] = digest(Path(localization).read_bytes())
    version = digest(json.dumps(version_inputs, sort_keys=True).encode())
    db.execute("INSERT OR REPLACE INTO meta VALUES('quest_schema',?)", (QUEST_SCHEMA,))
    db.execute("INSERT OR REPLACE INTO meta VALUES('quest_data_version',?)", (version,))
    db.commit()
    if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or db.execute('PRAGMA foreign_key_check').fetchall():
        raise ValueError('SQLite integrity check failed')
    counts = {key: db.execute(sql).fetchone()[0] for key, sql in {
        'quests': 'SELECT count(*) FROM p3_quests', 'native': "SELECT count(*) FROM p3_quests WHERE source_kind='native'",
        'reference': "SELECT count(*) FROM p3_quests WHERE source_kind='reference'", 'rewards': "SELECT count(*) FROM p3_quest_items WHERE item_kind='reward'",
        'supplies': "SELECT count(*) FROM p3_quest_items WHERE item_kind='supply'", 'targets': 'SELECT count(*) FROM p3_quest_targets',
        'dependencies': 'SELECT count(*) FROM p3_quest_dependencies'
    }.items()}
    db.close()
    report = {'schema': QUEST_SCHEMA, 'inputs': input_hashes, 'baseSha256': digest(base_file.read_bytes()), 'databaseSha256': digest((output / 'mhp3.sqlite').read_bytes()), 'counts': counts}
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
