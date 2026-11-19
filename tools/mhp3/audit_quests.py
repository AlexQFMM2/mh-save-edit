"""Audit a P3 quest extension without modifying the source or delivery."""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def audit(base_file, delivery):
    base_file, delivery = map(Path, (base_file, delivery))
    manifest = json.loads((delivery / 'manifest.json').read_text())
    if manifest.get('status') != 'success':
        raise ValueError('Quest delivery is not marked successful')
    if manifest['baseSha256'] != digest(base_file) or manifest['databaseSha256'] != digest(delivery / 'mhp3.sqlite'):
        raise ValueError('Quest delivery fingerprint mismatch')
    with sqlite3.connect(base_file) as base, sqlite3.connect(delivery / 'mhp3.sqlite') as db:
        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or db.execute('PRAGMA foreign_key_check').fetchall():
            raise ValueError('SQLite integrity or foreign key check failed')
        original = {row[0]: row[1] for row in base.execute("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        for name, sql in original.items():
            current = db.execute('SELECT sql FROM sqlite_master WHERE name=?', (name,)).fetchone()
            if not current or current[0] != sql:
                raise ValueError(f'Existing table changed: {name}')
        if dict(db.execute('SELECT * FROM meta'))['catalog_schema'] != dict(base.execute('SELECT * FROM meta'))['catalog_schema']:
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
    return {'status': 'success', 'counts': counts, 'databaseSha256': manifest['databaseSha256']}

if __name__ == '__main__':
    print(json.dumps(audit(*sys.argv[1:]), ensure_ascii=False, indent=2))
