# pi-gateway-models

[English](README.md) · **简体中文**

为 [Pi](https://pi.dev) 提供零配置的 OpenAI 兼容网关模型发现。

在 `models.json` 里声明网关时不写 `models`，扩展会从网关的 `GET /models` 接口拉取模型列表。网关没有提供的元数据（上下文长度、价格、思考等级、图片输入）会借用 Pi 内置目录里同名模型的信息。

## 安装

从 npm 安装：

```bash
pi install npm:pi-gateway-models
```

或从 git 安装：

```bash
pi install git:github.com/vfr456/pi-gateway-models
```

需要固定版本时在后面加上版本号，例如 `npm:pi-gateway-models@0.1.1` 或 `git:github.com/vfr456/pi-gateway-models@v0.1.1`。

## 使用

扩展本身不需要任何配置。像平常一样在 `~/.pi/agent/models.json` 里添加 provider，只是不写 `models`：

```json
{
  "providers": {
    "my-gateway": {
      "name": "My Gateway",
      "baseUrl": "https://gateway.example.com/v1",
      "api": "openai-completions",
      "apiKey": "$MY_GATEWAY_API_KEY"
    }
  }
}
```

满足以下条件的自定义 provider 都会被自动发现：

- 不是 Pi 内置的 provider；
- 同时配置了 `baseUrl` 和 `api`；
- 没有 `models`，或者 `models` 为空数组。

手写了 `models` 列表的 provider 不受影响。

## 工作方式

### 发现模型

扩展请求 `GET {baseUrl}/models`，读取 `data` 数组（OpenAI / OpenRouter 风格）。每个条目可以提供：

| 字段 | 用途 |
|---|---|
| `id` | 模型 ID（必填，缺失的条目会被跳过） |
| `display_name` | 显示名称 |
| `context_window` / `context_length` | 上下文长度 |
| `max_output_tokens` | 最大输出 token |
| `modalities.input` | 是否支持图片输入 |
| `pricing.prompt` / `completion` / `input_cache_read` / `input_cache_write` | 价格（按每 token 计，自动换算为每百万 token） |
| `reasoning`、`reasoning_levels` | 是否支持思考及思考等级（`"none"` 或 `"off"` 对应 Pi 的 off） |
| `type` | 只注册 `model` / `chat`（或未填写）的条目 |

### 借用 Pi 目录的元数据

网关没有返回的字段，会回退到 Pi 内置目录（或 `models-store.json` 里更新过的版本）中的同名模型。带厂商前缀的网关 ID，例如 `openai/gpt-…`、`ark/doubao-…`，会按最后一段匹配。能识别的模型家族：GPT / o 系列 / Codex、Claude、Gemini、DeepSeek、Qwen、GLM、Grok、Kimi、豆包、阶跃星辰。匹配不到的模型使用保守的默认值（32K 上下文、4K 输出、价格记 0）。

### 缓存与刷新

- 发现到的模型目录通过 Pi 自己的模型存储（`models-store.json`）保存，不另建缓存文件。
- **启动**：已经有保存的目录时直接使用，不发起网络请求。只有第一次启动（或 `baseUrl` 变更后）才会联网拉取，超时 3.5 秒。
- **刷新**：Pi 的模型刷新会拉取最新目录并保存，包括交互模式启动后的后台刷新和打开 `/model` 时的刷新。
- **离线**：设置了 `PI_OFFLINE` 时使用已保存的目录，不发起任何请求。

注意：`pi update --models` 不会加载扩展，所以不会刷新这些网关。

### 认证

发现请求按以下顺序取认证信息：

1. 通过 `/login` 保存的凭据（刷新时）；
2. provider 的 `apiKey`；
3. 自定义 `headers`：如果其中包含 `Authorization` 或 `X-API-Key`，就不再添加 Bearer 头。

`apiKey` 和请求头的值支持 Pi 的配置值语法：`$VAR`、`${VAR}`、`$$` / `$!` 转义，以及 `!command`（执行 shell 命令并使用去掉首尾空白后的输出，同一进程内只执行一次，超时 10 秒）。任何一个值无法解析时，会跳过这个网关的模型发现。

请求会拒绝重定向，凭据不会被转发到其他主机。

## 兼容性

已在 Pi 1.8.0 上测试。需要支持扩展 `refreshModels` 持久化（`models-store.json`）的 Pi 版本。

扩展会读取 Pi 的 `models-store.json` 文件结构，并使用 `@earendil-works/pi-ai` 的 `getBuiltinModelDataGeneratedAt()`。两者都不是文档公开的 API，Pi 后续版本可能需要扩展跟进更新。

## 许可证

[MIT](LICENSE)
