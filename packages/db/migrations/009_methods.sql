-- S7：方法库。用户方法与 AI 建议草稿分两张表（METH-006）：
-- method 只由用户的保存接口写入，origin 只能是 user；AI 只写 method_draft。

CREATE TABLE method (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  claim_md     TEXT NOT NULL,
  applies_when TEXT,
  not_when     TEXT NOT NULL,
  explanation  TEXT NOT NULL,
  origin       TEXT NOT NULL CHECK (origin = 'user'),
  -- 方法从哪里来：结论卡片、讨论侧栏、练习复盘，或直接新建
  source_kind  TEXT NOT NULL CHECK (source_kind IN ('conclusion', 'thread', 'review', 'manual')),
  source_id    TEXT,
  source_label TEXT NOT NULL DEFAULT '',
  -- 采纳的 AI 草稿：只记来源关系，内容由用户重写
  draft_id     TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT
);

-- 关联案例：结论、练习、节点、书；label 是关联时的快照，来源被删后仍说得清
CREATE TABLE method_link (
  method_id  TEXT NOT NULL REFERENCES method(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('conclusion', 'exercise', 'node', 'book')),
  ref_id     TEXT NOT NULL,
  label      TEXT NOT NULL DEFAULT '',
  book_id    TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (method_id, kind, ref_id)
);
CREATE INDEX idx_method_link_ref ON method_link(kind, ref_id);

-- AI 建议：只在草稿区，不进方法库。生成在后台，status 同练习反馈
CREATE TABLE method_draft (
  id           TEXT PRIMARY KEY,
  book_id      TEXT,
  source_kind  TEXT NOT NULL,
  source_id    TEXT,
  source_label TEXT NOT NULL DEFAULT '',
  payload      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
  error        TEXT,
  model_ref    TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  dismissed_at TEXT
);
