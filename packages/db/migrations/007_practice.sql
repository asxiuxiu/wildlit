-- S5：练习定义、作答轮次、用户产物、反馈
-- 新增产物类型只改 artifact.kind 的取值，不改这几张表（S5-4）。AI 只写 feedback，不写 artifact（S5-6）。

-- 删除来源分析不删除练习：book_id、source_id 不设外键，来源快照存在 source_snapshot（PRAC-005）
CREATE TABLE exercise (
  id              TEXT PRIMARY KEY,
  book_id         TEXT,
  source_kind     TEXT NOT NULL CHECK (source_kind IN ('node', 'edge', 'scene_group', 'run', 'lens', 'method', 'conclusion')),
  source_id       TEXT NOT NULL,
  title           TEXT NOT NULL,
  spec            TEXT NOT NULL,
  source_snapshot TEXT NOT NULL DEFAULT '{}',
  status          TEXT NOT NULL CHECK (status IN ('draft', 'active', 'closed')),
  created_at      TEXT NOT NULL
);
CREATE INDEX idx_exercise_source ON exercise(source_kind, source_id);

CREATE TABLE attempt (
  id           TEXT PRIMARY KEY,
  exercise_id  TEXT NOT NULL REFERENCES exercise(id) ON DELETE CASCADE,
  round        INTEGER NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('editing', 'submitted', 'frozen')),
  autosave     TEXT,
  autosaved_at TEXT,
  submitted_at TEXT,
  created_at   TEXT NOT NULL,
  UNIQUE(exercise_id, round)
);

-- 用户产物：只由用户的作答接口写入
CREATE TABLE artifact (
  id         TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES attempt(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_artifact_attempt ON artifact(attempt_id, kind);

-- 反馈：硬性条件提交时立即写入（status = pending），模型部分生成后合并为 ready；失败为 failed，硬性条件保留
CREATE TABLE feedback (
  id         TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES attempt(id) ON DELETE CASCADE,
  report     TEXT NOT NULL,
  model_ref  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
  error      TEXT,
  ready_at   TEXT
);
CREATE INDEX idx_feedback_attempt ON feedback(attempt_id, created_at);

-- 防代写扫描丢弃的条目：用于调提示词，不上报、不外传（S5 §4.4）
CREATE TABLE feedback_violation (
  id          TEXT PRIMARY KEY,
  feedback_id TEXT NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('ghostwrite', 'no_target')),
  section     TEXT NOT NULL,
  excerpt     TEXT NOT NULL,
  at          TEXT NOT NULL
);
