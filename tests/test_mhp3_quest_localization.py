import json
import tempfile
import unittest
from pathlib import Path

from tools.mhp3.quest_localization import event_goal, reviewed_input, sources


class QuestLocalizationTests(unittest.TestCase):
    def test_event_goal_takes_continuations_but_leaves_participation_notes(self):
        goal = '合成怪物\n1頭の狩猟'
        self.assertEqual(event_goal(goal + '\n参加条件:HR4以上'), (goal, 2))
        self.assertEqual(event_goal('未確認情報のみ'), ('', 0))

    def test_challenge_fields_come_from_the_challenge_columns(self):
        result = sources({
            'native': {'quests': []}, 'crosswalk': {'rows': []},
            'reference': {'rows': [{
                'category': 'challenge', 'sourceKey': 'wiki:1:0:1', 'nameJp': '合成試練',
                'referenceBlock': [
                    {'cells': ['☆1', '', '合成試練', '武器', '合成地図', '10z', '合成怪物', '100']},
                    {'cells': ['成功条件', '合成怪物1頭の討伐']},
                ],
            }]},
        })['mhp3:ref:wiki:1:0:1']
        self.assertEqual(result['map']['original'], '合成地図')
        self.assertEqual(result['monsters']['original'], '合成怪物')
        self.assertEqual(result['goal']['original'], '合成怪物1頭の討伐')
        self.assertEqual(result['description']['original'], '')

    def test_rejects_changed_originals_counts_codes_and_sources(self):
        origin = {'mhp3:q1': {'goal': {'source': 'native:1:text:1', 'original': '~A01合成1個'}}}
        hashes = {'native': 'synthetic'}
        valid = {**origin['mhp3:q1']['goal'], 'status': 'reviewed', 'zhHans': '~A01合成1个'}
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'review.json'

            def load(entry):
                path.write_text(json.dumps({
                    'schema': 'mhp3-quest-localization-v1', 'inputs': hashes,
                    'rows': {'mhp3:q1': {'goal': entry}},
                }))
                return reviewed_input(path, origin, hashes)

            self.assertEqual(load(valid)['mhp3:q1']['goal'], valid)
            for changed, expected in (
                ({'zhHans': '~A01合成2个'}, 'Changed digits'),
                ({'zhHans': '~A02合成1个'}, 'Changed control codes'),
                ({'original': '別の原文'}, 'Stale localization binding'),
                ({'source': 'native:2:text:1'}, 'Stale localization binding'),
            ):
                with self.subTest(changed=changed):
                    with self.assertRaisesRegex(ValueError, expected):
                        load({**valid, **changed})
