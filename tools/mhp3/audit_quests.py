"""Audit a P3 quest extension without modifying the source or delivery."""
import argparse
import hashlib
import json
import sqlite3
from collections import Counter
from contextlib import closing
from pathlib import Path

if __package__:
    from .quest_localization import localized_terms, read_inputs, reviewed_input, sources
else:
    from quest_localization import localized_terms, read_inputs, reviewed_input, sources

DISPLAY_COLUMNS = {'name_cn', 'goal_cn', 'goal_jp', 'location_name_cn', 'quest_type_name_cn', 'level_name_cn', 'detail_json'}
DISPLAY_DETAIL = {'failureCn', 'failureJp', 'descriptionCn', 'descriptionJp', 'monsterTextCn', 'monsterTextJp',
                  'clientCn', 'clientJp', 'textSource', 'goals'}


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def readonly(path):
    return closing(sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True))


def all_rows(db, name):
    quoted = '"' + name.replace('"', '""') + '"'
    return Counter(db.execute(f'SELECT * FROM {quoted}'))


def verify_invariants(previous, db):
    columns = [name for _, name, *_ in previous.execute('PRAGMA table_info(p3_quests)') if name not in DISPLAY_COLUMNS]
    keys = ','.join(columns)
    sql = f'SELECT {keys} FROM p3_quests ORDER BY quest_key'
    if previous.execute(sql).fetchall() != db.execute(sql).fetchall():
        raise ValueError('Quest identities or non-text fields changed')
    for relation in ('p3_quest_items', 'p3_quest_targets'):
        if all_rows(previous, relation) != all_rows(db, relation):
            raise ValueError(f'Quest relationship changed: {relation}')
    stable_terms = """SELECT quest_key,term_kind,label FROM p3_quest_search_terms
      WHERE term_kind IN ('id','reward','supply')"""
    if Counter(previous.execute(stable_terms)) != Counter(db.execute(stable_terms)):
        raise ValueError('Existing ID, reward or supply search terms changed')
    detail_query = 'SELECT quest_key,detail_json FROM p3_quests ORDER BY quest_key'
    def details(connection):
        return {key: {name: value for name, value in json.loads(raw).items() if name not in DISPLAY_DETAIL}
                for key, raw in connection.execute(detail_query)}
    current = details(db)
    if details(previous) != current:
        raise ValueError('Quest spawn, condition or training data changed')
    return sum(len(entry['spawns']) for entry in current.values())


def verify_localization(db, review):
    translated = Counter()
    search_terms = {(key, kind, label) for key, kind, label in db.execute(
        'SELECT quest_key,term_kind,label FROM p3_quest_search_terms')}
    for key, name_cn, name_jp, goal_cn, goal_jp, location, quest_type, raw in db.execute(
        'SELECT quest_key,name_cn,name_jp,goal_cn,goal_jp,location_name_cn,quest_type_name_cn,detail_json FROM p3_quests'
    ):
        fields = review[key]
        detail = json.loads(raw)
        def display(field):
            return fields[field]['zhHans'] or fields[field]['original']
        if (name_cn, name_jp, goal_cn, goal_jp, location, quest_type) != (
            display('name'), fields['name']['original'], fields['goal']['zhHans'] or '', fields['goal']['original'],
            display('map') or '未收录', display('type') or '未收录'
        ):
            raise ValueError(f'Localized summary differs from source: {key}')
        for field, prop in (('description', 'description'), ('failure', 'failure'),
                            ('client', 'client'), ('monsters', 'monsterText')):
            if (detail[f'{prop}Cn'], detail[f'{prop}Jp']) != (fields[field]['zhHans'], fields[field]['original']):
                raise ValueError(f'Localized detail differs from source: {key}/{field}')
        for kind, value in localized_terms(fields):
            label = ' '.join(value.split())
            if any(char.isalnum() for char in label) and (key, kind, label) not in search_terms:
                raise ValueError(f'Missing localized search term: {key}/{kind}')
        translated.update((field, entry['status']) for field, entry in fields.items())
    return {field: {status: count for (name, status), count in sorted(translated.items()) if name == field}
            for field in sorted({name for name, _ in translated})}


def audit(base_file, delivery, previous=None, research_root=None, localization=None):
    base_file, delivery = map(Path, (base_file, delivery))
    manifest = json.loads((delivery / 'manifest.json').read_text())
    if manifest.get('status') != 'success':
        raise ValueError('Quest delivery is not marked successful')
    if manifest['baseSha256'] != digest(base_file) or manifest['databaseSha256'] != digest(delivery / 'mhp3.sqlite'):
        raise ValueError('Quest delivery fingerprint mismatch')
    result = {}
    with readonly(base_file) as base, readonly(delivery / 'mhp3.sqlite') as db:
        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or db.execute('PRAGMA foreign_key_check').fetchall():
            raise ValueError('SQLite integrity or foreign key check failed')
        original = {row[0]: row[1] for row in base.execute("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        for name, sql in original.items():
            current = db.execute('SELECT sql FROM sqlite_master WHERE name=?', (name,)).fetchone()
            if not current or current[0] != sql:
                raise ValueError(f'Existing table changed: {name}')
            if name != 'meta' and all_rows(base, name) != all_rows(db, name):
                raise ValueError(f'Existing table contents changed: {name}')
        base_meta = dict(base.execute('SELECT * FROM meta'))
        new_meta = dict(db.execute('SELECT * FROM meta'))
        if {key: val for key, val in new_meta.items() if key not in ('quest_schema','quest_data_version')} != base_meta:
            raise ValueError('Base catalog metadata changed')
        counts = {
            'quests': db.execute('SELECT count(*) FROM p3_quests').fetchone()[0],
            'native': db.execute("SELECT count(*) FROM p3_quests WHERE source_kind='native'").fetchone()[0],
            'reference': db.execute("SELECT count(*) FROM p3_quests WHERE source_kind='reference'").fetchone()[0],
            'rewards': db.execute("SELECT count(*) FROM p3_quest_items WHERE item_kind='reward'").fetchone()[0],
            'supplies': db.execute("SELECT count(*) FROM p3_quest_items WHERE item_kind='supply'").fetchone()[0],
            'targets': db.execute('SELECT count(*) FROM p3_quest_targets').fetchone()[0],
        }
        if counts != manifest['counts'] or counts['native'] != 331 or counts['reference'] != 66:
            raise ValueError(f'Quest counts mismatch: {counts}')
        if 'localizationSha256' in manifest:
            if not all((previous, research_root, localization)) or manifest['localizationSha256'] != digest(localization):
                raise ValueError('Localized audits require the previous database and matching frozen inputs')
            with readonly(previous) as old:
                result['spawns'] = verify_invariants(old, db)
                if result['spawns'] != 10684:
                    raise ValueError('Unexpected number of spawn configurations')
            inputs, input_hashes = read_inputs(research_root)
            confirmed = reviewed_input(localization, sources(inputs), input_hashes)
            result['localization'] = verify_localization(db, confirmed)
    return {'status': 'success', 'counts': counts, 'databaseSha256': manifest['databaseSha256'], **result}

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base_file')
    parser.add_argument('delivery')
    parser.add_argument('--previous')
    parser.add_argument('--research-root')
    parser.add_argument('--localization')
    args = parser.parse_args()
    print(json.dumps(audit(args.base_file, args.delivery, args.previous, args.research_root, args.localization),
                     ensure_ascii=False, indent=2))
