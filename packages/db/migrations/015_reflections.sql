-- 个人积累独立于书。跨书引用保存当时的摘录，删除原书不级联删除个人思考。
CREATE INDEX idx_passage_offset ON block(book_id, "offset");
CREATE TABLE reflection (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK (revision > 0),
  content TEXT NOT NULL CHECK (json_valid(content)),
  updated_at TEXT NOT NULL
);
CREATE INDEX reflection_recent ON reflection(updated_at DESC);
CREATE TABLE reflection_revision (
  reflection_id TEXT NOT NULL REFERENCES reflection(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  content TEXT NOT NULL CHECK (json_valid(content)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (reflection_id, revision)
);
-- 对话不会修改个人记录，保留讨论时的版本号。
CREATE TABLE reflection_dialogue (
  id TEXT PRIMARY KEY,
  reflection_id TEXT NOT NULL REFERENCES reflection(id) ON DELETE CASCADE,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  at TEXT NOT NULL
);
CREATE INDEX reflection_turn ON reflection_dialogue(reflection_id, at);
