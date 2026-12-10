-- S6：产物版本、重写、结束练习、可选复盘
-- 版本存完整快照，不存 diff（PRAC-053）；快照写入后不可改，冻结后产物不可改（S6 §6）。

CREATE TABLE artifact_version (
  id          TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES artifact(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  snapshot    TEXT NOT NULL,
  frozen      INTEGER NOT NULL DEFAULT 0 CHECK (frozen IN (0, 1)),
  label       TEXT,
  created_at  TEXT NOT NULL,
  UNIQUE(artifact_id, seq)
);

CREATE TRIGGER artifact_version_immutable
BEFORE UPDATE ON artifact_version
BEGIN
  SELECT RAISE(ABORT, 'artifact_version is immutable');
END;

CREATE TRIGGER artifact_frozen_readonly
BEFORE UPDATE OF content ON artifact
WHEN EXISTS (SELECT 1 FROM artifact_version WHERE artifact_id = OLD.id AND frozen = 1)
BEGIN
  SELECT RAISE(ABORT, 'artifact is frozen');
END;

-- 旧轮被重写或练习结束时关闭；attempt.status 的 CHECK 不改，关闭单独记一列
ALTER TABLE attempt ADD COLUMN closed_at TEXT;
-- 重写时作为初值的版本
ALTER TABLE attempt ADD COLUMN base_version_id TEXT;
-- 可选复盘（PRAC-074）
ALTER TABLE attempt ADD COLUMN review TEXT;
ALTER TABLE attempt ADD COLUMN reviewed_at TEXT;

-- 反馈针对的提交版本
ALTER TABLE feedback ADD COLUMN version_id TEXT;

ALTER TABLE exercise ADD COLUMN closed_at TEXT;

-- S5 已提交的轮次补一条提交版本，反馈挂到这个版本上
INSERT INTO artifact_version (id, artifact_id, seq, snapshot, frozen, label, created_at)
SELECT 'av_' || lower(hex(randomblob(6))), af.id, 1, af.content, 0, '提交', COALESCE(at.submitted_at, af.updated_at)
FROM artifact af JOIN attempt at ON at.id = af.attempt_id
WHERE at.status = 'submitted';

UPDATE feedback SET version_id = (
  SELECT v.id FROM artifact_version v JOIN artifact af ON af.id = v.artifact_id WHERE af.attempt_id = feedback.attempt_id
);

-- S5 的「再练一轮」留下的旧轮：已有更新的一轮，关闭
UPDATE attempt SET closed_at = created_at
WHERE round < (SELECT MAX(round) FROM attempt a2 WHERE a2.exercise_id = attempt.exercise_id);

CREATE INDEX idx_artifact_version_artifact ON artifact_version(artifact_id, seq);
