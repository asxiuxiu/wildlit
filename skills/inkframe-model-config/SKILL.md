---
name: inkframe-model-config
description: 给墨构 INKFRAME 配置模型来源。探测应用数据目录、按供应商预设写入 models.json（预设 + API Key + 默认模型），再调供应商 /models 校验并回填真实模型清单，打开设置页或重启应用后自动导入。当用户说“给墨构配模型”“inkframe 配 key”“模型列表不对”“换个默认模型”“配置 API”时使用。
---

# 墨构模型配置

墨构启动时会把本机配置里有密钥的供应商预设自动导成「设置 · 模型来源」，并设好默认模型。这个 skill 只改配置文件，不碰数据库、不打印密钥。

把本目录放进 agent 的 skills 目录（如 `~/.kimi-code/skills/`）即可使用；命令都在 `SKILL.md` 所在目录执行。

## 目录

| 运行方式 | 配置目录 |
|---|---|
| 开发（`pnpm dev:desktop`） | `%APPDATA%\inkframe`（macOS/Linux 见下） |
| 打包后的应用 | `%APPDATA%\墨构 INKFRAME` |
| 切换过工作区 | 数据目录是 `.../data` 时用它的上一级；否则就是数据目录本身 |
| 显式指定 | `INKFRAME_CONFIG_DIR`，其次是 `INKFRAME_DATA_DIR` |

`scripts/inkframe-models.mjs detect` 会列出所有候选目录和哪个有数据库/配置文件，并自动选最近使用的那个。任何命令都可以加 `--dir <目录>` 覆盖。

## 最快路径

```bash
# 1. 看目录和预设
node scripts/inkframe-models.mjs detect
node scripts/inkframe-models.mjs list

# 2. 写入并校验（会真的请求供应商 /models）
node scripts/inkframe-models.mjs apply --preset moonshot --key sk-xxx --model kimi-k3.1-pro

# 3. 打开一次「设置 · 模型来源」（或重启应用）后，来源和默认模型就绪
```

`apply` 会把供应商返回的模型清单写回 `models.json`，不用手抄模型名。密钥被拒绝、地址不对、目录里没有 `/models` 时会明确报错。

## 常用操作

```bash
# 只看供应商现在有哪些模型，并回填
node scripts/inkframe-models.mjs verify --preset deepseek --write

# 换默认模型
node scripts/inkframe-models.mjs use --preset openrouter --model anthropic/claude-opus-5.5

# 自建网关 / 中转
node scripts/inkframe-models.mjs apply --preset custom --key sk-xxx \
  --base-url https://gateway.example.com/v1 --protocol openai-chat \
  --models "gpt-6.2-astra,GPT-6.2 Astra,1050000"

# 删除某个来源（同时删掉它的密钥）
node scripts/inkframe-models.mjs remove --preset custom
```

`--models` 用分号分隔多个模型，每项是 `id,显示名,上下文长度`，显示名和上下文可省略。地址必须带对版本段：OpenAI 兼容一般到 `/v1`，智谱到 `/api/paas/v4`，豆包到 `/api/v3`，千帆到 `/v2`，OpenCode Console 到 `/inference/openai/v1`，OpenCode Go 到 `/inference/go/openai/v1`。

OpenCode Console 的 `-free` 模型要求使用官方 OpenCode 客户端，`apply` 会自动过滤；Go 订阅用 `opencode-go` 预设。

## 配置文件

`models.json`（推荐，一个文件搞定）：

```json
{
  "presets": [
    {
      "key": "moonshot",
      "label": "Kimi (月之暗面)",
      "protocol": "openai-chat",
      "baseUrl": "https://api.moonshot.cn/v1",
      "models": [{ "id": "kimi-k3.1-pro", "displayName": "Kimi K3.1 Pro", "contextWindow": 1048576 }]
    }
  ],
  "keys": { "moonshot": "sk-..." },
  "default": "moonshot/kimi-k3.1-pro"
}
```

也继续支持旧文件：`presets.json`（数组或 `{ presets }`）和 `dev-keys.json`（`{ "预设key": "sk-..." }`）。优先级从低到高：旧 `data` 目录里的文件、主配置目录里的旧文件、`models.json`。同 key 的预设以 `models.json` 为准。

`default` 是 `预设key/模型id`。写了就按它设默认模型；不写则用第一个有密钥的预设的第一个模型。

## 行为与边界

- 每次启动都会按配置同步 `dev:<preset>` 来源的地址、协议和模型清单；来源名改过会保留。
- 密钥不复制进数据库或系统安全存储：请求时按来源回查配置，改完密钥下一次请求就生效；在界面里填过的密钥优先。预设和来源清单在启动或打开设置页时同步。
- 密钥是明文写在用户数据目录，仅限本机。不要把 `models.json`、`dev-keys.json` 提交进仓库；回复用户时也不要复述完整密钥。
- 打包时把整个 `skills/inkframe-model-config/` 目录放进应用资源（例如 `resources/skills/inkframe-model-config/`），终端用户就能用同一个 skill 配模型。

## 排错

| 现象 | 处理 |
|---|---|
| `detect` 选错目录 | 加 `--dir`，或先设 `INKFRAME_CONFIG_DIR` |
| 401 / 403 | 密钥无效或没有该供应商权限；确认不是把别家的 key 填给了这个预设 |
| `/models` 返回 404 | 该供应商不提供模型列表（如智谱、豆包、千帆）；用 `--models` 手填，或在应用里点「保存并测试」 |
| 应用里看不到新来源 | 配置写进了另一个用户数据目录；用 `detect` 核对，或重启应用 |
| 改完配置没变化 | 打开一次设置页或重启应用让服务重新读配置；运行中的讨论/分析不受影响 |
