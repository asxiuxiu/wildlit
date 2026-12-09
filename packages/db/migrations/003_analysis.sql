-- S2: 镜头、运行、工具调用、节点、关系、证据

CREATE TABLE lens (
  id         TEXT PRIMARY KEY,
  key        TEXT NOT NULL,
  version    INTEGER NOT NULL,
  name       TEXT NOT NULL,
  spec       TEXT NOT NULL,
  builtin    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT,
  UNIQUE(key, version)
);

CREATE TABLE run (
  id           TEXT PRIMARY KEY,
  book_id      TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  lens_id      TEXT NOT NULL REFERENCES lens(id),
  lens_version INTEGER NOT NULL,
  scope        TEXT NOT NULL,
  model_ref    TEXT NOT NULL,
  status       TEXT NOT NULL,
  paused       INTEGER NOT NULL DEFAULT 0,
  stop_reason  TEXT,
  token_in     INTEGER DEFAULT 0,
  token_out    INTEGER DEFAULT 0,
  started_at   TEXT,
  ended_at     TEXT,
  error        TEXT
);

CREATE INDEX idx_run_book ON run(book_id);
CREATE INDEX idx_run_status ON run(status);

CREATE TABLE tool_call (
  id          TEXT PRIMARY KEY,
  run_id      TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  tool        TEXT NOT NULL,
  args        TEXT NOT NULL,
  result      TEXT,
  ok          INTEGER NOT NULL,
  error       TEXT,
  duration_ms INTEGER,
  at          TEXT NOT NULL,
  UNIQUE(run_id, seq)
);

CREATE INDEX idx_tool_call_run ON tool_call(run_id);

CREATE TABLE run_rejected (
  id      TEXT PRIMARY KEY,
  run_id  TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  reason  TEXT NOT NULL,
  payload TEXT NOT NULL,
  at      TEXT NOT NULL
);

CREATE INDEX idx_run_rejected_run ON run_rejected(run_id);

CREATE TABLE node (
  id         TEXT PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  book_id    TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  summary    TEXT NOT NULL,
  attrs      TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'ai_draft',
  incomplete INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_node_run ON node(run_id);
CREATE INDEX idx_node_book ON node(book_id);
CREATE INDEX idx_node_type ON node(type);

CREATE TABLE edge (
  id         TEXT PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  book_id    TEXT NOT NULL REFERENCES book(id) ON DELETE CASCADE,
  from_node  TEXT NOT NULL REFERENCES node(id) ON DELETE CASCADE,
  to_node    TEXT NOT NULL REFERENCES node(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  note       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(from_node, to_node, type)
);

CREATE INDEX idx_edge_run ON edge(run_id);
CREATE INDEX idx_edge_book ON edge(book_id);
CREATE INDEX idx_edge_from ON edge(from_node);
CREATE INDEX idx_edge_to ON edge(to_node);

CREATE TABLE evidence (
  id         TEXT PRIMARY KEY,
  node_id    TEXT REFERENCES node(id) ON DELETE CASCADE,
  edge_id    TEXT REFERENCES edge(id) ON DELETE CASCADE,
  block_id   INTEGER NOT NULL,
  char_start INTEGER NOT NULL,
  char_end   INTEGER NOT NULL,
  quote      TEXT NOT NULL,
  status     TEXT NOT NULL,
  located_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (node_id IS NOT NULL OR edge_id IS NOT NULL)
);

CREATE INDEX idx_evidence_node ON evidence(node_id);
CREATE INDEX idx_evidence_edge ON evidence(edge_id);
CREATE INDEX idx_evidence_block ON evidence(block_id);
