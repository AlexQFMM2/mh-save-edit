"""Project verified P3 task fields and keep reference-only data distinguishable."""

import re
import unicodedata
from collections import defaultdict

QUEST_TABLES = ('p3_quest_dependencies', 'p3_quest_search_terms', 'p3_quest_targets', 'p3_quest_items', 'p3_quests')
QUEST_SCHEMA = 'mhp3-quests-v2'


def quest_rank(category, stars):
    if category == 'village':
        return 'low'
    if category == 'guild' and stars is not None and 1 <= stars <= 8:
        return 'low' if stars <= 5 else 'high'
    return 'other'


def reference_numbers(value):
    lines = unicodedata.normalize('NFKC', value).splitlines()
    def number(index, suffix):
        if index >= len(lines):
            return None
        match = re.fullmatch(rf'([0-9]+)\s*{suffix}', lines[index].strip())
        return int(match[1]) if match else None
    return {'reward': number(0, '[zZ]'), 'fee': number(1, '[zZ]'), 'timeMinutes': number(2, '分')}


def reward_draw(flag, ordinal):
    if flag == 32768:
        return ('fixed-first' if ordinal == 0 else 'random'), None
    if flag == 32769:
        return 'single-draw', '本组抽选一次'
    if flag == 32770:
        return 'training-rank', '训练达到对应评级时发放'
    if 248 <= flag <= 257:
        return 'conditional', '满足对应的完成数量条件时发放'
    return 'unknown', None


def supply_deliveries(header_hex):
    header = bytes.fromhex(header_hex)
    deliveries = {0: ('initial', None)}
    for offset in (12, 20):
        mode, group = header[offset:offset + 2]
        if mode == 1:
            deliveries[group] = ('timed', '任务进行中定时交付，时机由游戏抽选')
        if mode == 2:
            deliveries[group] = ('monster-count', '达到指定怪物计数时交付')
    return deliveries


def native_goal_monsters(info_hex):
    raw = bytes.fromhex(info_hex)
    return list(dict.fromkeys(
        int.from_bytes(raw[offset + 4:offset + 6], 'little')
        for offset in (40, 48)
        if int.from_bytes(raw[offset:offset + 4], 'little') & 1
        and int.from_bytes(raw[offset + 6:offset + 8], 'little')
    ))


def condition(kind, text, source='原生条件', **fields):
    return {'kind': kind, 'text': text, 'source': source, **fields}


def condition_tree(rule):
    for op in ('all', 'any'):
        if op in rule:
            return condition(op, '', children=[condition_tree(child) for child in rule[op]])
    for field, op, text in (('allCompleted', 'all', '完成以下全部任务'),
                            ('anyCompleted', 'any', '完成以下任一任务')):
        if field in rule:
            return condition(op, text, questKeys=[f'mhp3:q{v}' for v in rule[field]])
    if 'completedOtherTasksAtLeast' in rule:
        value = rule['completedOtherTasksAtLeast']
        return condition('count', f"在下列任务中至少完成 {value['count']} 种",
                         questKeys=[f'mhp3:q{v}' for v in value['ids']])
    for field, action in (('allMonsterHuntCountsAtLeast', '狩猎'), ('allMonsterCaptureCountsAtLeast', '捕获')):
        if field in rule:
            value = rule[field]
            return condition('count', f"下列怪物各{action}至少 {value['count']} 次", monsterIds=value['monsterIds'])
    for field, text in (('uniqueVillageCompletionsAtLeast', '至少完成 {} 种村任务'),
                        ('capturedMonsterSpeciesAtLeast', '至少捕获 {} 种怪物'),
                        ('sumCurrentQuestPointsAtLeast', '任务点数累计至少 {} 点')):
        if field in rule:
            return condition('count', text.format(rule[field]))
    if rule.get('always'):
        return condition('always', '无额外任务前置条件')
    if rule.get('firstHotSpringConversation'):
        return condition('source', '首次与温泉柜台交谈')
    if 'savedCounter' in rule:
        value = rule['savedCounter']
        return condition('count', f"{value['referenceMeaning']}至少 {value['threshold']}", '独立资料说明')
    if 'referenceMeaning' in rule or 'referenceText' in rule:
        return condition('source', rule.get('referenceText') or rule['referenceMeaning'], '独立资料说明')
    raise ValueError(f'Unknown P3 quest condition shape: {sorted(rule)}')


def condition_edges(nodes):
    for node in nodes:
        yield from node.get('questKeys', ())
        yield from condition_edges(node.get('children', ()))


def reference_monsters_by_quest(appearance):
    bindings = defaultdict(set)
    for row in appearance:
        for link in row['links']:
            if 'referenceSourceKey' in link:
                bindings[link['referenceSourceKey']].add(row['monsterId'])
    return bindings
