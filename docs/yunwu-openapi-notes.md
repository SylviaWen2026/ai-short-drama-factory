# 云雾 OpenAPI 对接记录

文档来源：`docs/yunwu-openapi.json`

导出时间：2026-05-25

## 已确认接口

### 分镜/提示词

- `POST /v1/chat/completions`
- 标签：`GPTs 相关`
- 请求体字段：`model`、`messages`、`temperature`、`stream`、`max_tokens`、`response_format`、`tools` 等
- 当前软件接入方式：OpenAI 兼容协议，默认路径 `/chat/completions`

### Grok 视频生成

- `POST /v1/video/create`
- 标签：`视频模型/grok 视频生成/视频统一格式`
- 请求体字段：`model`、`prompt`、`aspect_ratio`、`size`、`images`
- 示例：`model: grok-video-3`，`aspect_ratio: 9:16`，`size: 1080P`
- 返回字段：`id`、`status`、`status_update_time`

### Grok 视频查询

- `GET /v1/video/query`
- 查询参数：`id`
- 返回字段：`id`、`status`、`video_url`、`enhanced_prompt`、`status_update_time`

### 即梦 / Seedance 视频生成

- `POST /jimeng/submit/videos`
- 标签：`视频模型/即梦 视频生成`
- 请求字段：`prompt`、`image_url`、`duration`、`aspect_ratio`、`cfg_scale`
- 文档示例未传 `model` 字段；即梦在云雾中是专用接口服务，不是通过模型名路由
- 返回任务字段：`data.task_id`，部分示例中 `data` 直接是任务 ID 字符串

### 即梦 / Seedance 视频查询

- `GET /jimeng/fetch/{task_id}`
- 路径参数：`task_id`
- 成片地址在示例中位于深层字段：`data.data.data.video` 或 `data.data.data.data.video`

### MiniMax 上传音频

- `POST /minimax/v1/files`
- 标签：`MINIMAX官方`
- 请求格式：`multipart/form-data`
- 请求字段：`purpose`、`file`
- 文档示例：`purpose: prompt_audio`
- 返回字段：`file.file_id`、`file.bytes`、`file.created_at`、`file.filename`、`file.purpose`、`base_resp`

### MiniMax 声音克隆

- `POST /minimax/v1/voice_clone`
- 标签：`MINIMAX官方`
- 请求字段：`file_id`、`voice_id`、`clone_prompt`、`text`、`model`、`language_boost`、`need_noise_reduction`、`need_volume_normalization`、`aigc_watermark`
- 当前软件流程：先调用 `/minimax/v1/files` 上传音频拿 `file_id`，再调用 `/minimax/v1/voice_clone` 创建 `voice_id`

### MiniMax 同步语音合成

- `POST /minimax/v1/t2a_v2`
- 标签：`MINIMAX官方`、`语音合成`
- 用途：后续根据 `voice_id` 给分镜台词生成配音

### MiniMax 异步语音合成

- `POST /minimax/v1/t2a_async_v2`
- `GET /minimax/v1/query/t2a_async_query_v2`
- 查询参数：`task_id`
- 返回字段：`task_id`、`status`、`file_id`、`base_resp`

## 当前注意点

- 导出的文档中没有 `/minimax/v1/files/upload`，实际上传路径应使用 `/minimax/v1/files`。
- Grok 视频查询返回的成片字段是 `video_url`。
- Grok 视频创建接口返回的是任务 `id`，因此应按异步任务处理。
