-- S3 补充：运行深度（快速 / 深入）。旧运行都是快速档。
ALTER TABLE run ADD COLUMN depth TEXT NOT NULL DEFAULT 'quick' CHECK (depth IN ('quick', 'deep'));
