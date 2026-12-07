import type { ExtensionAPI, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { Api, Model, RefreshModelsContext, ThinkingLevelMap } from "@earendil-works/pi-ai";
import { builtinModels, getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/all";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";

type CatalogModel = {
  id: string;
  display_name?: string;
  context_window?: number;
  context_length?: number;
  max_output_tokens?: number;
  modalities?: { input?: string[] };
  pricing?: {
    prompt?: string;
    completion?: string;
    input_cache_read?: string;
    input_cache_write?: string;
  };
  reasoning?: boolean;
  reasoning_levels?: string[];
  type?: string;
};
const publicCatalog = builtinModels();
const bundledAt = getBuiltinModelDataGeneratedAt();

type Gateway = {
  id: string;
  baseUrl: string;
  api: string;
  apiKey?: string;
  headers?: Record<string, string>;
};

async function readGateways(): Promise<Gateway[]> {
  const content = await readFile(join(getAgentDir(), "models.json"), "utf8").catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (content === undefined) return [];

  let providers: Record<string, Omit<Gateway, "id"> & { models?: unknown[] }> | undefined;
  try {
    providers = JSON.parse(stripComments(content).replace(/^\uFEFF/, "")).providers;
  } catch {
    console.warn("pi-gateway-models: models.json is not valid JSON, skipping model discovery");
    return [];
  }
  const builtinIds = new Set(publicCatalog.getProviders().map((provider) => provider.id));

  // 只发现未配置静态模型列表的自定义 provider。
  return Object.entries(providers ?? {}).flatMap(([id, config]) => {
    if (builtinIds.has(id) || !config?.baseUrl || !config.api || config.models?.length) return [];
    return [{ ...config, id, baseUrl: config.baseUrl.replace(/\/+$/, "") }];
  });
}

const commandResults = new Map<string, string | undefined>();

// 与 Pi 的配置值规则一致："!" 开头执行命令取输出（进程内缓存），否则展开 $VAR / ${VAR}。
function resolveDiscoveryValue(value?: string): string | undefined {
  if (!value) return undefined;

  if (value.startsWith("!")) {
    if (!commandResults.has(value)) {
      try {
        const output = execSync(value.slice(1), { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] });
        commandResults.set(value, output.trim() || undefined);
      } catch {
        commandResults.set(value, undefined);
      }
    }
    return commandResults.get(value);
  }

  let missing = false;
  const resolved = value.replace(/\$([!$])|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (_match, escaped, braced, bare) => {
      if (escaped) return escaped;
      const env = process.env[braced ?? bare] || undefined;
      if (env === undefined) missing = true;
      return env ?? "";
    },
  );
  return missing ? undefined : resolved;
}

// 与 Pi 保持一致：只去掉字符串外的 // 行注释。
function stripComments(text: string) {
  let result = "";
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      result += text.slice(index, end + 1);
      index = end;
    } else if (char === "/" && text[index + 1] === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      result += "\n";
    } else {
      result += char;
    }
  }
  return result;
}

type CachedCatalog = Record<string, { lastModified?: number; models: Model<Api>[] }>;

async function readPiCatalog(): Promise<CachedCatalog> {
  try {
    return JSON.parse(await readFile(join(getAgentDir(), "models-store.json"), "utf8"));
  } catch {
    return {};
  }
}

const modelFamilies: [RegExp, string[], string][] = [
  [/^(gpt-|o[1-9](?:-|$)|codex-)/, ["openai", "openai-codex"], "openai"],
  [/^claude-/, ["anthropic"], "anthropic"],
  [/^gemini-/, ["google", "google-vertex"], "google"],
  [/^deepseek-/, ["deepseek"], "deepseek"],
  [/^qwen/, ["qwen-token-plan", "qwen-token-plan-cn"], "qwen"],
  [/^glm-/, ["zai"], "z-ai"],
  [/^grok-/, ["xai"], "x-ai"],
  [/^kimi-/, ["moonshotai", "moonshotai-cn"], "moonshotai"],
  [/^doubao-/, [], "bytedance"],
  [/^step-/, [], "stepfun"],
];

function matchPiModel(id: string, cache: CachedCatalog) {
  // 网关可能带 vendor/ 或 ark/ 之类前缀；查询时再试一次去掉前缀的 ID，不改实际请求。
  const candidates = [...new Set([id, id.slice(id.lastIndexOf("/") + 1)])];
  for (const candidate of candidates) {
    const family = modelFamilies.find(([pattern]) => pattern.test(candidate));
    if (!family) continue;

    const [, providers, namespace] = family;
    for (const provider of providers) {
      const match = lookupPiModel(provider, candidate, cache);
      if (match) return match;
    }
    return lookupPiModel("openrouter", namespace + "/" + candidate, cache);
  }
  return undefined;
}

function lookupPiModel(provider: string, id: string, cache: CachedCatalog) {
  const entry = cache[provider];
  const updated = bundledAt === undefined || (entry?.lastModified ?? 0) > bundledAt;
  const cached = updated && entry?.models.find((model) =>
    (!model.type || model.type === "chat") && model.id === id,
  );
  return cached || publicCatalog.getModel(provider, id);
}

function costPerMillion(value: string | number | undefined) {
  if (value == null || value === "") return undefined;
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 0 ? rate * 1_000_000 : undefined;
}

const thinkingLevels = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

function toPiModels(catalog: CatalogModel[], piCatalog: CachedCatalog) {
  return catalog
    .filter(({ id, type }) => (!type || type === "model" || type === "chat"))
    .map((model) => {
      const { id, pricing } = model;
      // 空的 reasoning_levels 视为未知，沿用参考模型。
      const levels = model.reasoning_levels?.length ? model.reasoning_levels : undefined;
      const reference = matchPiModel(id, piCatalog);
      const input: ("text" | "image")[] = model.modalities?.input
        ? model.modalities.input.includes("image") ? ["text", "image"] : ["text"]
        : reference?.input ?? ["text"];
      const reasoning = model.reasoning ?? (levels ? thinkingLevels.some((level) => levels.includes(level)) : undefined)
        ?? reference?.reasoning ?? false;
      const referenceLevels = reference?.thinkingLevelMap;
      let thinkingLevelMap: ThinkingLevelMap | undefined = reasoning ? referenceLevels : undefined;
      if (reasoning && levels) {
        thinkingLevelMap = {
          // 网关通常用 OpenAI 风格的 "none" 表示关闭思考。
          off: levels.includes("none") ? "none" : levels.includes("off") ? "off" : referenceLevels?.off,
          ...Object.fromEntries(thinkingLevels.map((level) => [level, levels.includes(level) ? level : null])),
        };
      }

      const referenceCost = reference?.cost;
      const apiRates = {
        input: costPerMillion(pricing?.prompt),
        output: costPerMillion(pricing?.completion),
        cacheRead: costPerMillion(pricing?.input_cache_read),
        cacheWrite: costPerMillion(pricing?.input_cache_write),
      };
      const useReferenceTiers = Object.values(apiRates).every((rate) => rate === undefined);
      return {
        id,
        name: model.display_name ?? reference?.name ?? id,
        reasoning,
        input,
        contextWindow: model.context_window ?? model.context_length ?? reference?.contextWindow ?? 32768,
        maxTokens: model.max_output_tokens ?? reference?.maxTokens ?? 4096,
        cost: {
          input: apiRates.input ?? referenceCost?.input ?? 0,
          output: apiRates.output ?? referenceCost?.output ?? 0,
          cacheRead: apiRates.cacheRead ?? referenceCost?.cacheRead ?? 0,
          cacheWrite: apiRates.cacheWrite ?? referenceCost?.cacheWrite ?? 0,
          ...(useReferenceTiers && referenceCost?.tiers ? { tiers: referenceCost.tiers } : {}),
        },
        ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
      };
    });
}

function parseCatalog(payload: unknown): CatalogModel[] {
  const data = (payload as { data?: CatalogModel[] } | null)?.data;
  if (!Array.isArray(data)) throw new Error("Invalid model catalog: expected a `data` array");

  // 跳过缺少 ID 的条目，不让个别脏数据拖垮整个目录。
  return data.filter((entry) => typeof entry?.id === "string" && entry.id);
}

type StoredCatalog = RefreshModelsContext["stored"] | CachedCatalog[string];

async function registerGateway(pi: ExtensionAPI, gateway: Gateway, piCatalog: CachedCatalog) {
  function discoveryHeaders(key?: string) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(gateway.headers ?? {})) {
      const resolved = resolveDiscoveryValue(value);
      if (resolved === undefined) return undefined;
      headers.set(name, resolved);
    }
    if (!headers.has("Authorization") && !headers.has("X-API-Key")) {
      if (!key) return undefined;
      headers.set("Authorization", `Bearer ${key}`);
    }
    return headers;
  }

  async function fetchModels(headers: Headers, signal: AbortSignal) {
    const response = await fetch(gateway.baseUrl + "/models", {
      headers,
      redirect: "error",
      signal,
    });
    if (!response.ok) throw new Error(`${gateway.id}: model catalog request failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);

    return toPiModels(parseCatalog(await response.json()), await readPiCatalog());
  }

  // Pi 持久化的是完整模型；baseUrl 变化后旧目录作废，注册时去掉 provider 等运行时字段。
  function restore(stored: StoredCatalog): ProviderModelConfig[] | undefined {
    if (!stored?.models.length || stored.models.some((model) => model.baseUrl !== gateway.baseUrl)) return undefined;
    return stored.models.map(({ provider, baseUrl, ...model }) => model as ProviderModelConfig);
  }

  let models: ProviderModelConfig[] = restore(piCatalog[gateway.id]) ?? [];

  // 没有已持久化的目录时才在启动阶段拉取，供首次使用和 --list-models；之后的刷新交给 /model 等触发的 refreshModels。
  if (models.length === 0 && process.env.PI_OFFLINE === undefined) {
    const headers = discoveryHeaders(resolveDiscoveryValue(gateway.apiKey));
    if (headers) models = await fetchModels(headers, AbortSignal.timeout(3500)).catch(() => models);
  }

  pi.registerProvider(gateway.id, {
    baseUrl: gateway.baseUrl,
    api: gateway.api,
    models,
    async refreshModels({ allowNetwork, credential, stored, publish, signal }) {
      if (!allowNetwork) return restore(stored) ?? models;

      const headers = discoveryHeaders(credential?.type === "api_key" ? credential.key : resolveDiscoveryValue(gateway.apiKey));
      if (!headers) return models;

      const updated = await fetchModels(headers, signal);
      const persisted = updated.map((model) => ({ ...model, provider: gateway.id, api: gateway.api, baseUrl: gateway.baseUrl }));
      if (await publish({ persist: { models: persisted as Model<Api>[], checkedAt: Date.now() } })) models = updated;
      return models;
    },
  });
}

export default async function (pi: ExtensionAPI) {
  const [gateways, piCatalog] = await Promise.all([readGateways(), readPiCatalog()]);
  await Promise.all(gateways.map((gateway) => registerGateway(pi, gateway, piCatalog)));
}
