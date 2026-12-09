-- S4：讨论、用户结论、节点修订、证据增删、用户关系、重新检查
-- AI 消息、用户消息、用户结论分表保存，写入路径各自独立（DEC-044）。

CREATE TABLE thread (
  id          TEXT PRIMARY KEY,
  book_id     TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('node', 'edge', 'evidence', 'exercise')),
  target_id   TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_thread_target ON thread(target_kind, target_id);

-- 只增：消息写入后不再修改
CREATE TABLE message (
  id           TEXT PRIMARY KEY,
  thread_id    TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('user', 'ai')),
  author_model TEXT,
  content      TEXT NOT NULL,
  refs         TEXT NOT NULL DEFAULT '[]',
  status       TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'interrupted')),
  at           TEXT NOT NULL
);
CREATE INDEX idx_message_thread ON message(thread_id, at);

-- 用户结论：编辑正文时新起一行并用 supersedes 指向旧行；删除只记 deleted_at
CREATE TABLE conclusion (
  id           TEXT PRIMARY KEY,
  book_id      TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  thread_id    TEXT REFERENCES thread(id) ON DELETE SET NULL,
  target_kind  TEXT NOT NULL,
  target_id    TEXT NOT NULL,
  body_md      TEXT NOT NULL,
  applies_when TEXT,
  not_when     TEXT,
  review       TEXT NOT NULL CHECK (review IN ('discussing', 'confirmed', 'disputed', 'needs_reread')),
  primary_flag INTEGER NOT NULL DEFAULT 0,
  supersedes   TEXT,
  at           TEXT NOT NULL,
  deleted_at   TEXT
);
CREATE INDEX idx_conclusion_target ON conclusion(target_kind, target_id);

CREATE TABLE node_revision (
  id      TEXT PRIMARY KEY,
  node_id TEXT NOT NULL REFERENCES node(id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  op      TEXT NOT NULL DEFAULT 'edit',
  patch   TEXT NOT NULL,
  before  TEXT NOT NULL,
  note    TEXT,
  at      TEXT NOT NULL,
  UNIQUE(node_id, seq)
);

ALTER TABLE node ADD COLUMN reviewed_by_user INTEGER NOT NULL DEFAULT 0;
-- 写入 children_hash 时各下层节点的哈希，用来指出「哪几个下层变了」
ALTER TABLE node ADD COLUMN children_seen TEXT NOT NULL DEFAULT '{}';

ALTER TABLE evidence ADD COLUMN role TEXT NOT NULL DEFAULT 'supports';
ALTER TABLE evidence ADD COLUMN origin TEXT NOT NULL DEFAULT 'ai';
ALTER TABLE evidence ADD COLUMN removed_at TEXT;
ALTER TABLE evidence ADD COLUMN removed_reason TEXT;

ALTER TABLE edge ADD COLUMN removed_at TEXT;

-- 重新检查：以某个节点为目标的局部运行
ALTER TABLE run ADD COLUMN target_node_id TEXT;
