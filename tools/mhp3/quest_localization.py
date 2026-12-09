"""Bind reviewed quest text to the original fields before building the P3 catalog."""

import hashlib
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path

INPUTS = {
    'native': 'mhp3/quest-preflight-20261111/identity-text-v2/result.json',
    'crosswalk': 'mhp3/quest-native-20261111/reference-crosswalk-v1.json',
    'reference': 'mhp3/quest-native-20261111/reference-only-fields-v1.json',
    'terminology': 'generated/mh-save-edit/terminology/versions/gu-pass-02/manifest.json',
}
TEXT_FIELDS = ('name', 'goal', 'failure', 'description', 'monsters', 'client')
FIELDS = (*TEXT_FIELDS, 'map', 'type')
CONTROL_CODE = re.compile(r'~[A-Z][0-9A-F]{2}|[\x00-\x08\x0e-\x1f]')
NUMBER = re.compile(r'[0-9]+')
EVENT_GOAL = re.compile(r'.+(?:狩猟|討伐|捕獲|納品)(?:すること|せよ)?[。！!]*')


def checksum(value):
    return hashlib.sha256(value).hexdigest()


def read_inputs(research_root, require_terminology=True):
    paths = {name: Path(research_root) / path for name, path in INPUTS.items()
             if name != 'terminology' or require_terminology}
    payloads = {name: path.read_bytes() for name, path in paths.items()}
    data = {name: json.loads(raw) for name, raw in payloads.items()}
    hashes = {name: checksum(raw) for name, raw in payloads.items()}
    if not require_terminology:
        return data, hashes
    terms = paths['terminology'].with_name('terminology.sqlite')
    term_hash = checksum(terms.read_bytes())
    if term_hash != data['terminology']['outputs'][terms.name]:
        raise ValueError('GU terminology fingerprint mismatch')
    return data, {**hashes, 'guTerms': term_hash}


def field(source, original):
    return {'source': source, 'original': original or ''}


def cell(cells, index):
    return cells[index] if index < len(cells) else ''


def event_goal(note):
    lines = note.splitlines()
    for end, line in enumerate(lines, 1):
        text = ''.join(lines[:end])
        if EVENT_GOAL.fullmatch(text):
            return '\n'.join(lines[:end]), end
        if line.endswith('タイムアップでクリア') and '狩猟した上で' in text:
            if cell(lines, end).startswith('※') and lines[end].endswith('で自動的にクエストクリア'):
                end += 1
            return '\n'.join(lines[:end]), end
    return '', 0


def sources(data):
    native = {row['nativeId']: row for row in data['native']['quests']}
    rows = {}
    for row in data['crosswalk']['rows']:
        native_id = row['nativeId']
        quest_key = f'mhp3:q{native_id}'
        sections = {value['index']: value['text'] for value in native[native_id]['texts']}
        fields = {name: field(f'native:{native_id}:text:{index}', sections[index])
                  for index, name in enumerate(TEXT_FIELDS)}
        cells = row['referenceBlock'][0]['cells']
        is_drill = row['category'] == 'training' and len(cells) == 11
        map_column = 7 if row['category'] == 'training' and not is_drill else 4
        fields['map'] = field(f"{row['sourceKey']}:cell:{map_column}", cell(cells, map_column))
        fields['type'] = (field(f"{row['sourceKey']}:training-format", '演習') if is_drill
                          else field(f"{row['sourceKey']}:cell:3", cell(cells, 3)))
        rows[quest_key] = fields

    for row in data['reference']['rows']:
        key = row['sourceKey']
        blocks = row['referenceBlock']
        cells = blocks[0]['cells']
        is_event = row['category'] == 'event'
        map_column, monster_column = (5, 7) if is_event else (4, 6)
        fields = {name: field(f'{key}:{name}', '') for name in FIELDS}
        fields['name'] = field(f'{key}:title', row['nameJp'])
        fields['map'] = field(f'{key}:cell:{map_column}', cell(cells, map_column))
        fields['monsters'] = field(f'{key}:cell:{monster_column}', cell(cells, monster_column))
        fields['type'] = (field(f'{key}:cell:4', cell(cells, 4)) if is_event
                          else field(f'{key}:category', 'チャレンジ'))
        for block_index, block in enumerate(blocks[1:], 1):
            label, value = cell(block['cells'], 0), cell(block['cells'], 1)
            if label in ('成功条件', '達成条件'):
                fields['goal'] = field(f'{key}:block:{block_index}:cell:1', value)
            if is_event and label == '備考':
                goal, line_count = event_goal(value)
                if goal:
                    fields['goal'] = field(f'{key}:block:{block_index}:cell:1:lines:0:{line_count}', goal)
        rows[f'mhp3:ref:{key}'] = fields
    return rows


def unique_entries(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'Duplicate localization key: {key}')
        result[key] = value
    return result


def reviewed_input(path, origin, input_hashes):
    review = json.loads(Path(path).read_bytes(), object_pairs_hook=unique_entries)
    if review.get('schema') != 'mhp3-quest-localization-v1' or review.get('inputs') != input_hashes:
        raise ValueError('Localization input fingerprints do not match')
    rows = review['rows']
    if rows.keys() != origin.keys():
        raise ValueError('Localization quest keys do not match')
    for key, fields in origin.items():
        if rows[key].keys() != fields.keys():
            raise ValueError(f'Localization fields do not match: {key}')
        for name, binding in fields.items():
            entry = rows[key][name]
            original = binding['original']
            if any(entry.get(prop) != value for prop, value in binding.items()):
                raise ValueError(f'Stale localization binding: {key}/{name}')
            translation = entry.get('zhHans')
            status = entry.get('status')
            if status == 'reviewed' and original.strip() and isinstance(translation, str) and translation.strip():
                if CONTROL_CODE.findall(original) != CONTROL_CODE.findall(translation):
                    raise ValueError(f'Changed control codes: {key}/{name}')
                numbers = lambda value: NUMBER.findall(unicodedata.normalize('NFKC', CONTROL_CODE.sub('', value)))
                if Counter(numbers(original)) != Counter(numbers(translation)):
                    raise ValueError(f'Changed digits: {key}/{name}')
            elif status == ('fallback' if original.strip() else 'missing') and translation is None:
                if status == 'fallback' and not entry.get('reason'):
                    raise ValueError(f'Missing fallback reason: {key}/{name}')
            else:
                raise ValueError(f'Invalid localization status: {key}/{name}')
    return rows


def localized_terms(fields):
    for name, kind in (('name', 'name'), ('goal', 'goal'), ('monsters', 'monster'), ('map', 'map'), ('type', 'type')):
        entry = fields[name]
        yield kind, entry['original']
        if entry['zhHans'] and entry['zhHans'] != entry['original']:
            yield kind, entry['zhHans']


def apply_localization(db, rows, normalize):
    for key, fields in rows.items():
        details, category, stars = db.execute(
            'SELECT detail_json, system_key, star FROM p3_quests WHERE quest_key=?', (key,)
        ).fetchone()
        detail = json.loads(details)
        for field_name, prop in (('failure', 'failure'), ('description', 'description'),
                                 ('monsters', 'monsterText'), ('client', 'client')):
            detail[f'{prop}Jp'] = fields[field_name]['original']
            detail[f'{prop}Cn'] = fields[field_name]['zhHans']
        if any(fields[name]['zhHans'] for name in TEXT_FIELDS):
            detail['textSource'] = 'reviewed'
        # Goals in this section are display text. Unlock, target and spawn data remain in their existing records.
        goal = fields['goal']
        if goal['original']:
            detail['goals'] = [{'kind': 'source', 'text': goal['zhHans'] or goal['original'],
                                'source': '任务目标原文' if detail['source']['kind'] == 'native' else '独立资料'}]
        localized = lambda name: fields[name]['zhHans'] or fields[name]['original']
        db.execute('''UPDATE p3_quests
          SET name_cn=?, goal_cn=?, goal_jp=?, location_name_cn=?, quest_type_name_cn=?,
              level_name_cn=CASE WHEN system_key IN ('event','challenge') THEN ? ELSE level_name_cn END,
              detail_json=? WHERE quest_key=?''',
                   (localized('name'), goal['zhHans'] or '', goal['original'], localized('map') or '未收录',
                    localized('type') or '未收录', ('活动' if category == 'event' else '挑战') +
                    (f' {stars}★' if stars else ''), json.dumps(detail, ensure_ascii=False), key))
        db.execute("DELETE FROM p3_quest_search_terms WHERE quest_key=? AND term_kind IN ('name','goal','monster','map','type')", (key,))
        search_rows = {(kind, ' '.join(value.split()), normalize(value)) for kind, value in localized_terms(fields) if value.strip()}
        db.executemany('''INSERT INTO p3_quest_search_terms (quest_key,term_kind,label,normalized_text) VALUES (?,?,?,?)''',
                       [(key, kind, label, term) for kind, label, term in sorted(search_rows) if term])
