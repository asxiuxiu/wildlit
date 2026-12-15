-- 来源的自定义请求头（JSON 对象，例如 {"x-opencode-session":"...","user-agent":"..."}）。
-- 聊天、流式回复、模型列表和连接测试都会带上；列表接口不返回具体值。
ALTER TABLE source ADD COLUMN headers TEXT NOT NULL DEFAULT '{}';
