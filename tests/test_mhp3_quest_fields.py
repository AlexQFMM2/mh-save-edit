import unittest

from tools.mhp3.quest_fields import condition_edges, condition_tree, native_goal_monsters, quest_rank, reference_numbers, reward_draw, supply_deliveries


class P3QuestFieldsTest(unittest.TestCase):
    def test_rank_and_reference_numbers_use_their_own_fields(self):
        self.assertEqual([quest_rank('guild', level) for level in (3, 5, 6, 8)], ['low', 'low', 'high', 'high'])
        self.assertEqual(quest_rank('village', 6), 'low')
        self.assertEqual(reference_numbers('３００００ｚ\n２５００ｚ\n３０分'), {
            'reward': 30000, 'fee': 2500, 'timeMinutes': 30,
        })
        self.assertEqual(reference_numbers('—\n０ｚ\n—'), {'reward': None, 'fee': 0, 'timeMinutes': None})

    def test_fixed_draw_and_weighted_pool_are_distinct(self):
        self.assertEqual(reward_draw(32768, 0), ('fixed-first', None))
        self.assertEqual(reward_draw(32768, 1), ('random', None))
        self.assertEqual(reward_draw(32769, 0)[0], 'single-draw')
        self.assertEqual(reward_draw(32770, 0)[0], 'training-rank')
        self.assertEqual(reward_draw(249, 0)[0], 'conditional')
        self.assertEqual(reward_draw(32771, 0)[0], 'unknown')

    def test_goal_and_delivery_flags_do_not_use_text_guessing(self):
        info = bytearray(72)
        info[40:48] = bytes([1, 0, 0, 0, 40, 0, 1, 0])
        info[48:56] = bytes([2, 0, 0, 0, 42, 0, 2, 0])
        self.assertEqual(native_goal_monsters(info.hex()), [40])
        header = bytearray(148)
        header[12:14] = bytes([1, 1])
        header[20:22] = bytes([2, 2])
        self.assertEqual({i: delivery[0] for i, delivery in supply_deliveries(header.hex()).items()},
                         {0: 'initial', 1: 'timed', 2: 'monster-count'})

    def test_condition_links_keep_any_and_all_groups(self):
        tree = condition_tree({'any': [
            {'anyCompleted': [101, 102]},
            {'all': [{'allCompleted': [201]}, {'uniqueVillageCompletionsAtLeast': 30}]},
        ]})
        self.assertEqual(tree['kind'], 'any')
        self.assertEqual(tree['children'][1]['kind'], 'all')
        self.assertEqual(list(condition_edges([tree])), ['mhp3:q101', 'mhp3:q102', 'mhp3:q201'])
