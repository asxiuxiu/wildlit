CREATE TABLE writing_plan (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE writing_plan_revision (
  plan_id TEXT NOT NULL REFERENCES writing_plan(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plan_id, revision)
);
