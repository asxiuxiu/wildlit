# 象外 WILDLIT · 图像与视频

## 从一个场景开始

1. 在构思稿中选择「带到影像」，核对「所属构思」。可以先写一段画面描述，暂时不接服务。
2. 打开「影像服务 → 添加服务」。给每个模型或 MCP 工具各存一项。图像和视频独立选择，聊天模型、看图模型不参与生成。
3. 先试一幅概念图。选择图像服务，填写描述，按需添加参考图。点「预览生成请求」，检查地址、模型、提示词和图片，确认后才会发送。
4. 在作品预览中选一张图做首帧，切到视频。用镜头描述说明视角、运动和节奏。支持尾帧的服务还可以指定最后一幅画面。先看请求，再确认生成。
5. 图像与视频会留在当前构思。需要交给独立的游戏、美术、剪辑工具时，可以下载文件。象外不会在本机启动游戏引擎或执行服务返回的代码。

画面描述、镜头描述和首尾帧都可以分别试。图像服务可以单独使用，视频服务也可以直接从文字开始。

## 连接方式

| 生成类型与协议 | 服务地址 | 请求与结果 |
| --- | --- | --- |
| 图像 · OpenAI 兼容 | 填版本根路径，如 `https://api.openai.com/v1` | 纯文字用 `POST /images/generations`。带图用 [`POST /images/edits`](https://developers.openai.com/api/reference/resources/images/methods/edit/)，上传单个 `image` 文件。支持 `model`、`prompt`、可选 `size`。读取 `data[0].b64_json` 或 `data[0].url`。 |
| 视频 · 火山方舟 | `https://ark.cn-beijing.volces.com/api/v3` | 使用[创建视频任务](https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh)和[查询视频任务](https://docs.volcengine.com/docs/ark/get-video-generation-task-api?lang=zh)。可选首帧或首尾两帧、比例和时长。读取 `content.video_url`。 |
| 视频 · 兼容 /videos | 服务商提供的兼容 API 根路径 | 向 `/videos` 提交 multipart，支持 `model`、`prompt`、可选 `size`、`seconds`、`input_reference` 首帧。轮询 `/videos/{id}`，完成后读取 `/videos/{id}/content`。仅供仍提供此协议的第三方服务使用。[OpenAI 原视频接口已停止服务](https://developers.openai.com/api/docs/guides/video-generation/)。 |
| 图像或视频 · MCP | 填完整 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 端点，例如已经由用户启动的本机服务 `http://127.0.0.1:8080/mcp` | 按工具定义配置参数名。仅在确认生成时初始化连接，指定工具调用一次。支持 JSON 响应和 SSE 进度加最终结果。 |

请使用可信服务。远程地址须为 HTTPS，本机支持 `http://localhost`、`http://127.0.0.1` 和 `http://[::1]`。地址不能带凭证、查询串或片段。Bearer 密钥请通过专用密码框填写。无鉴权的本机服务可以留空。保存配置不会向服务发出请求。

模型 ID、尺寸、比例、参考图要求、时长以服务商实际提供的能力为准。可选参数留空时不发该字段。

## MCP 工具示例

假设工具名为 `animate`。它接收一段文字、首尾帧以及可选的参数。请查看该工具的输入定义，按下表设置。名称在此仅作演示，实际填写服务上的字段名。

| 页面字段 | 示例值 | 数据形式 |
| --- | --- | --- |
| MCP 工具名 | `animate` | `tools/call` 的 `name` |
| 提示词参数 | `story` | 字符串 |
| 模型参数 | `model_id` | 填了模型 ID 才发送，默认字段名为 `model` |
| 首帧参数、尾帧参数 | `start`、`end` | 各一个带 MIME 的 Base64 data URL 字符串 |
| 尺寸或比例参数 | `ratio` | 字符串，例如 `16:9` |
| 时长参数 | `duration` | 整数秒 |

仅支持顶层参数。工具不接收的可选字段请留空。图像工具最多选一张参考图。MCP 采用 `initialize`、`notifications/initialized`、`tools/call` 的顺序，支持协议版本 2025-11-25、2025-06-18 和 2025-03-26。服务端签发会话 ID 时，后续请求带上该 ID，结束时尝试关闭会话。暂不支持 stdio、由应用启动本地进程、OAuth、嵌套参数、断线续传，或只返回异步任务 ID 的 MCP 工具。

支持以下[工具结果](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)之一。

- `content` 中的 `image.data`、内嵌 `resource.blob`、HTTPS `resource_link.uri`。
- `structuredContent` 中以 `data`、`b64_json`、`image_url`、`video_url` 或 `url` 命名的字符串字段。
- `text` 中的单个 HTTPS 链接、图片或视频 data URL，或含上列字段的 JSON 对象。

每次只保留一个结果。下载链接必须直达文件，使用解析到公网地址的域名和 HTTPS 标准端口。下载请求不携带服务密钥、不跟随重定向。不读取服务提供的本机文件路径。

## 本机数据与失败恢复

- 发送前和结果保存前都会核对服务版本、所属构思和所选图片。只提交确认框中的描述、模型参数和指定图片。参考链接、取舍说明、其他构思的内容和聊天历史不自动附带。
- 本机导入的参考图保存为最长边 1600 像素以内的 WebP 静态副本。生成结果支持 PNG、JPEG、WebP，单张上限 16 MiB。视频支持 MP4 和 WebM，单条上限 64 MiB。预览还取决于系统支持的编码。
- 密钥使用桌面安全存储，按本机工作区隔离。更换服务地址时要重新输入或清除密钥。服务配置与密钥均不参与工作区备份、分享导出或同步。手动移动工作区目录后也需重填影像服务密钥。删除服务保留作品。
- 数据库迁移 018 为每个构思单独保存媒体内容、描述、参数和所选图片的引用。工作区备份包含作品，因此占用空间会随作品数量增加。文本导出和书库同步均不包含生成记录。删除构思会连带删除它的本机作品。请提前下载要单独保留的文件。
- 数据库大于 4 MiB 时，备份按块把数据库写入 ZIP，不再压缩数据库条目。超出常规 ZIP 容量时使用 ZIP64。这样可以限制内存占用，但备份文件可能更大。分镜表顺序、配图选择和影像台草稿仍是本机视图状态，恢复后可以从参考板或作品重新选择。
- 生成请求最多等待 15 分钟。停止等待、断网或关闭应用后，外部服务可能继续运行并计费。本机不会自动重新提交。遇到超时、错误或过期提示，请先在服务侧确认是否已产生结果，再决定是否重试。
- 协议测试使用合成图片、文件头和模拟服务。可运行 `pnpm exec vitest run packages/server/test/media.test.ts packages/server/test/workspace.test.ts`。接入真实服务后，建议先用低成本参数检查一个短片或一张图，并确认可正常预览与下载。
