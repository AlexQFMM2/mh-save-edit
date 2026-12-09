PRAGMA foreign_keys=ON;
CREATE TABLE p3_quests (
  quest_key TEXT PRIMARY KEY,
  native_id INTEGER UNIQUE,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('native','reference')),
  source_key TEXT NOT NULL,
  source_order INTEGER NOT NULL,
  name_cn TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_jp TEXT NOT NULL,
  goal_cn TEXT NOT NULL,
  goal_en TEXT NOT NULL,
  goal_jp TEXT NOT NULL,
  system_key TEXT NOT NULL,
  system_name_cn TEXT NOT NULL,
  level_id INTEGER NOT NULL,
  level_name_cn TEXT NOT NULL,
  rank_key TEXT NOT NULL,
  star INTEGER,
  quest_type_id INTEGER NOT NULL,
  quest_type_name_cn TEXT NOT NULL,
  location_id INTEGER NOT NULL,
  location_name_cn TEXT NOT NULL,
  time_minutes REAL,
  fee INTEGER,
  reward INTEGER,
  key_status TEXT NOT NULL CHECK(key_status IN ('normal','key','urgent')),
  is_placeholder INTEGER NOT NULL DEFAULT 0,
  detail_json TEXT NOT NULL CHECK(json_valid(detail_json))
);
CREATE TABLE p3_quest_items (
  row_id INTEGER PRIMARY KEY,
  quest_key TEXT NOT NULL REFERENCES p3_quests(quest_key),
  item_id INTEGER NOT NULL REFERENCES catalog_items(item_id),
  item_kind TEXT NOT NULL CHECK(item_kind IN ('reward','supply')),
  group_key TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  slot INTEGER,
  quantity INTEGER,
  raw_weight INTEGER,
  draw_kind TEXT NOT NULL,
  condition_text TEXT,
  source TEXT NOT NULL
);
CREATE TABLE p3_quest_targets (
  row_id INTEGER PRIMARY KEY,
  quest_key TEXT NOT NULL REFERENCES p3_quests(quest_key),
  monster_id INTEGER NOT NULL REFERENCES p3_monsters(monster_id),
  role TEXT NOT NULL CHECK(role IN ('target','large','small','extra','intruder','reference-appearance')),
  group_index INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  source TEXT NOT NULL,
  raw_json TEXT NOT NULL CHECK(json_valid(raw_json))
);
CREATE TABLE p3_quest_search_terms (
  row_id INTEGER PRIMARY KEY,
  quest_key TEXT NOT NULL REFERENCES p3_quests(quest_key),
  term_kind TEXT NOT NULL,
  label TEXT NOT NULL,
  normalized_text TEXT NOT NULL
);
CREATE INDEX p3_quest_order ON p3_quests(source_order,quest_key);
CREATE INDEX p3_quest_source ON p3_quests(source_key);
CREATE INDEX p3_quest_item_item ON p3_quest_items(item_id,quest_key,item_kind);
CREATE INDEX p3_quest_item_quest ON p3_quest_items(quest_key,item_kind,group_key,ordinal);
CREATE INDEX p3_quest_target_monster ON p3_quest_targets(monster_id,quest_key);
CREATE INDEX p3_quest_target_quest ON p3_quest_targets(quest_key,role,group_index,slot);
CREATE INDEX p3_quest_search ON p3_quest_search_terms(normalized_text,quest_key);
CREATE TABLE p3_quest_dependencies (
  quest_key TEXT NOT NULL REFERENCES p3_quests(quest_key),
  prerequisite_key TEXT NOT NULL REFERENCES p3_quests(quest_key),
  PRIMARY KEY (quest_key, prerequisite_key),
  CHECK (quest_key <> prerequisite_key)
);
CREATE INDEX p3_quest_prerequisite_lookup ON p3_quest_dependencies(prerequisite_key,quest_key);
