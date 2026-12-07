# pi-gateway-models

**English** · [简体中文](README.zh-CN.md)

Zero-config model discovery for OpenAI-compatible gateways in [Pi](https://pi.dev).

Declare a gateway in `models.json` without a `models` array, and this extension fills in the model list from the gateway's `GET /models` endpoint. Missing metadata (context window, pricing, thinking levels, image input) is borrowed from the matching model in Pi's built-in catalog.

## Install

From npm:

```bash
pi install npm:pi-gateway-models
```

Or from git:

```bash
pi install git:github.com/vfr456/pi-gateway-models
```

Append a version to pin a release, e.g. `npm:pi-gateway-models@0.1.1` or `git:github.com/vfr456/pi-gateway-models@v0.1.1`.

## Usage

There is nothing to configure for the extension itself. Add a provider to `~/.pi/agent/models.json` as usual, but leave out `models`:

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

The extension picks up every custom provider that:

- is not a built-in Pi provider,
- has both `baseUrl` and `api`,
- has no (or an empty) `models` array.

Providers with a hand-written `models` list are left alone.

## How it works

### Discovery

The extension requests `GET {baseUrl}/models` and reads the `data` array (OpenAI / OpenRouter style). Each entry may provide:

| Field | Used for |
|---|---|
| `id` | Model ID (required; entries without it are skipped) |
| `display_name` | Display name |
| `context_window` / `context_length` | Context window |
| `max_output_tokens` | Max output tokens |
| `modalities.input` | Image input support |
| `pricing.prompt` / `completion` / `input_cache_read` / `input_cache_write` | Cost (per token, converted to per million) |
| `reasoning`, `reasoning_levels` | Reasoning support and thinking levels (`"none"` or `"off"` maps to Pi's off level) |
| `type` | Only `model` / `chat` (or missing) entries are registered |

### Metadata from Pi's catalog

Any field the gateway does not report falls back to the same model in Pi's built-in catalog (or its newer copy in `models-store.json`). Gateway IDs with a vendor prefix such as `openai/gpt-…` or `ark/doubao-…` are matched by their last path segment. Families recognised: GPT / o-series / Codex, Claude, Gemini, DeepSeek, Qwen, GLM, Grok, Kimi, Doubao, Step. Unmatched models get conservative defaults (32K context, 4K output, zero cost).

### Caching and refresh

- The discovered catalog is persisted through Pi's own model store (`models-store.json`), not a separate cache file.
- **Startup**: if a stored catalog exists, it is used directly with no network request. Only the very first start (or after `baseUrl` changes) fetches the catalog, with a 3.5 s timeout.
- **Refresh**: Pi's model refresh — the background refresh after interactive startup and opening `/model` — fetches the latest catalog and stores it.
- **Offline**: with `PI_OFFLINE` set, the stored catalog is used and no requests are made.

Note: `pi update --models` does not load extensions, so it does not refresh these gateways.

### Authentication

The discovery request uses, in order:

1. the credential stored via `/login` (during refresh),
2. the provider's `apiKey`,
3. custom `headers` — if they contain `Authorization` or `X-API-Key`, no Bearer header is added.

`apiKey` and header values support Pi's config-value syntax: `$VAR`, `${VAR}`, `$$` / `$!` escapes, and `!command` (runs the shell command and uses its trimmed stdout, cached per process, 10 s timeout). If any value cannot be resolved, discovery is skipped for that gateway.

Redirects are refused, so credentials are never forwarded to another host.

## Compatibility

Tested with Pi 1.8.0. Requires a Pi version with extension `refreshModels` persistence support (`models-store.json`).

The extension reads Pi's `models-store.json` layout and `getBuiltinModelDataGeneratedAt()` from `@earendil-works/pi-ai`; neither is a documented public API, so a future Pi release may require an update.

## License

[MIT](LICENSE)
