-- 自由提问（LENS-080）：读者用自己的话提的问题，跟着运行保存；内置镜头的运行为 NULL。
ALTER TABLE run ADD COLUMN question TEXT;
