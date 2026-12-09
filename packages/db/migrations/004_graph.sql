-- S3：节点三轴（DEC-046）、写入时子节点哈希、视图状态、运行事件日志
-- 旧列 node.status 保留不删（迁移只增），新代码不再读它。

ALTER TABLE node ADD COLUMN origin TEXT NOT NULL DEFAULT 'ai';
ALTER TABLE node ADD COLUMN review TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE node ADD COLUMN children_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE node ADD COLUMN updated_at TEXT;

UPDATE node SET
  origin = CASE status WHEN 'user_confirmed' THEN 'user' ELSE 'ai' END,
  review = CASE status
    WHEN 'user_confirmed' THEN 'confirmed'
    WHEN 'needs_reread' THEN 'needs_reread'
    WHEN 'disputed' THEN 'disputed'
    ELSE 'draft'
  END,
  updated_at = created_at;

ALTER TABLE edge ADD COLUMN origin TEXT NOT NULL DEFAULT 'ai';
ALTER TABLE edge ADD COLUMN review TEXT NOT NULL DEFAULT 'draft';

-- 只存视图状态，导出时默认剔除（GRAPH-040）
CREATE TABLE view_state (
  key        TEXT PRIMARY KEY,
  positions  TEXT NOT NULL,
  viewport   TEXT NOT NULL,
  collapsed  TEXT NOT NULL,
  filters    TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

-- RunEvent 先落库再转发，SSE 断线用 after=<seq> 续传
CREATE TABLE run_event (
  run_id  TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  t       TEXT NOT NULL,
  payload TEXT NOT NULL,
  at      TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);
