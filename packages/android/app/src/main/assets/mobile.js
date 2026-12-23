"use strict";
var BYOKY_TRANSLATE_BUNDLE = (() => {
  // src/translate/adapter.ts
  var ADAPTERS = /* @__PURE__ */ new Map();
  function registerAdapter(adapter) {
    ADAPTERS.set(adapter.dialect ?? adapter.family, adapter);
  }
  function getAdapter(family) {
    const adapter = ADAPTERS.get(family);
    if (!adapter) {
      throw new Error(`No translation adapter registered for family: ${family}`);
    }
    return adapter;
  }
  function hasAdapter(family) {
    return ADAPTERS.has(family);
  }

  // src/providers.ts
  var PROVIDERS = {
    anthropic: {
      id: "anthropic",
      name: "Anthropic",
      authMethods: ["api_key", "oauth"],
      baseUrl: "https://api.anthropic.com"
    },
    openai: {
      id: "openai",
      name: "OpenAI",
      authMethods: ["api_key"],
      baseUrl: "https://api.openai.com"
    },
    gemini: {
      id: "gemini",
      name: "Google Gemini",
      authMethods: ["api_key"],
      baseUrl: "https://generativelanguage.googleapis.com"
    },
    mistral: {
      id: "mistral",
      name: "Mistral",
      authMethods: ["api_key"],
      baseUrl: "https://api.mistral.ai"
    },
    cohere: {
      id: "cohere",
      name: "Cohere",
      authMethods: ["api_key"],
      baseUrl: "https://api.cohere.com"
    },
    xai: {
      id: "xai",
      name: "xAI (Grok)",
      authMethods: ["api_key"],
      baseUrl: "https://api.x.ai"
    },
    deepseek: {
      id: "deepseek",
      name: "DeepSeek",
      authMethods: ["api_key"],
      baseUrl: "https://api.deepseek.com",
      chatPath: "/chat/completions"
    },
    perplexity: {
      id: "perplexity",
      name: "Perplexity",
      authMethods: ["api_key"],
      baseUrl: "https://api.perplexity.ai",
      chatPath: "/chat/completions"
    },
    groq: {
      id: "groq",
      name: "Groq",
      authMethods: ["api_key"],
      baseUrl: "https://api.groq.com",
      chatPath: "/openai/v1/chat/completions"
    },
    together: {
      id: "together",
      name: "Together AI",
      authMethods: ["api_key"],
      baseUrl: "https://api.together.xyz"
    },
    fireworks: {
      id: "fireworks",
      name: "Fireworks AI",
      authMethods: ["api_key"],
      baseUrl: "https://api.fireworks.ai",
      chatPath: "/inference/v1/chat/completions"
    },
    openrouter: {
      id: "openrouter",
      name: "OpenRouter",
      authMethods: ["api_key"],
      baseUrl: "https://openrouter.ai/api"
    },
    azure_openai: {
      id: "azure_openai",
      name: "Azure OpenAI",
      authMethods: ["api_key"],
      // Placeholder — each tenant has its own `<resource>.openai.azure.com`.
      // The real host is stored on the credential row and used at proxy time.
      baseUrl: "https://YOUR_RESOURCE.openai.azure.com",
      // The credential holds the resource root; Azure's v1 API serves chat
      // under /openai/v1 (the model field names the deployment).
      chatPath: "/openai/v1/chat/completions",
      requiresCustomBaseUrl: true
    },
    ollama: {
      id: "ollama",
      name: "Ollama (local)",
      authMethods: ["api_key"],
      // Placeholder — the real host is per-credential (typically
      // http://localhost:11434). Ollama exposes an OpenAI-compatible surface
      // at /v1/chat/completions.
      baseUrl: "http://localhost:11434",
      chatPath: "/v1/chat/completions",
      requiresCustomBaseUrl: true
    },
    lm_studio: {
      id: "lm_studio",
      name: "LM Studio (local)",
      authMethods: ["api_key"],
      // Placeholder — the real host is per-credential (LM Studio defaults to
      // http://localhost:1234). OpenAI-compatible server.
      baseUrl: "http://localhost:1234",
      chatPath: "/v1/chat/completions",
      requiresCustomBaseUrl: true
    }
  };

  // src/models.ts
  var FRONTIER = {
    tools: true,
    toolChoice: true,
    parallelToolCalls: true,
    vision: true,
    structuredOutput: true,
    systemPrompt: true,
    streaming: true,
    reasoning: true
  };
  var MODELS = [
    // ─── Anthropic ───────────────────────────────────────────────────────────
    // Opus and Sonnet 5.5 and 5.6 and Fable 5.1 and 5.2 reject a forced
    // tool_choice (`any` / `tool`) with a 400; Haiku 5.5 accepts one.
    {
      id: "claude-opus-5-6",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Opus 5.6",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: { ...FRONTIER, toolChoice: false },
      prices: [{ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, cacheWriteLong: 8 }]
    },
    {
      id: "claude-sonnet-5-6",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Sonnet 5.6",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: { ...FRONTIER, toolChoice: false },
      prices: [{ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteLong: 4 }]
    },
    {
      id: "claude-opus-5-5",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Opus 5.5",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: { ...FRONTIER, toolChoice: false },
      prices: [{ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, cacheWriteLong: 8 }]
    },
    {
      id: "claude-sonnet-5-5",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Sonnet 5.5",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: { ...FRONTIER, toolChoice: false },
      prices: [{ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteLong: 4 }]
    },
    {
      id: "claude-haiku-5-5",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Haiku 5.5",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      prices: [
        { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, cacheWriteLong: 0.2 },
        { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625, cacheWriteLong: 1, abovePromptTokens: 1e5 }
      ]
    },
    {
      id: "claude-fable-5-2",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Fable 5.2",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: { ...FRONTIER, toolChoice: false },
      prices: [{ input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10, cacheWriteLong: 16 }]
    },
    {
      id: "claude-fable-5-1",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Fable 5.1",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: { ...FRONTIER, toolChoice: false },
      prices: [{ input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5, cacheWriteLong: 20 }]
    },
    {
      id: "claude-opus-4-7",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Opus 4.7",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      prices: [{ input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25, cacheWriteLong: 10 }]
    },
    {
      id: "claude-sonnet-4-6",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Sonnet 4.6",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      prices: [{ input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, cacheWriteLong: 6 }]
    },
    {
      id: "claude-haiku-4-5-20251001",
      providerId: "anthropic",
      family: "anthropic",
      displayName: "Claude Haiku 4.5",
      contextWindow: 2e5,
      maxOutput: 64e3,
      capabilities: FRONTIER,
      prices: [{ input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25, cacheWriteLong: 2 }]
    },
    // ─── OpenAI ──────────────────────────────────────────────────────────────
    {
      id: "gpt-5.5",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-5.5",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      prices: [
        { input: 5, output: 30, cacheRead: 0.5 },
        { input: 10, output: 45, cacheRead: 1, abovePromptTokens: 272e3 }
      ]
    },
    // GPT-6 (model pages and live calls 2026-11-01, 2026-12-08, 2026-12-22 and
    // 2026-12-23): the Astras and 6.2 Sol can't turn reasoning off; Terra and
    // Luna can. All take tools with reasoning on through the Responses API.
    {
      id: "gpt-6.3-astra",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-6.3 Astra",
      contextWindow: 105e4,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      chatTools: "never",
      prices: [
        { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, cacheWriteLong: 20 },
        { input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20, cacheWriteLong: 40, abovePromptTokens: 272e3 }
      ]
    },
    {
      id: "gpt-6.1-terra",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-6.1 Terra",
      contextWindow: 105e4,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      chatTools: "reasoning-off",
      prices: [
        { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25, cacheWriteLong: 2.5 },
        { input: 2, output: 7.5, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteLong: 5, abovePromptTokens: 272e3 }
      ]
    },
    {
      id: "gpt-6.2-astra",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-6.2 Astra",
      contextWindow: 105e4,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      chatTools: "never",
      prices: [
        { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, cacheWriteLong: 20 },
        { input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20, cacheWriteLong: 40, abovePromptTokens: 272e3 }
      ]
    },
    {
      id: "gpt-6.2-sol",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-6.2 Sol",
      contextWindow: 105e4,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      chatTools: "never",
      prices: [
        { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteLong: 5 },
        { input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5, cacheWriteLong: 10, abovePromptTokens: 272e3 }
      ]
    },
    {
      id: "gpt-6-astra",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-6 Astra",
      contextWindow: 105e4,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      chatTools: "never",
      prices: [
        { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5, cacheWriteLong: 25 },
        { input: 20, output: 75, cacheRead: 2, cacheWrite: 25, cacheWriteLong: 50, abovePromptTokens: 272e3 }
      ]
    },
    {
      id: "gpt-6-luna",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-6 Luna",
      contextWindow: 105e4,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      chatTools: "reasoning-off",
      prices: [
        { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, cacheWriteLong: 0.25 },
        { input: 0.2, output: 0.75, cacheRead: 0.02, cacheWrite: 0.25, cacheWriteLong: 0.5, abovePromptTokens: 272e3 }
      ]
    },
    {
      id: "gpt-5.4",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-5.4",
      contextWindow: 1e6,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      prices: [
        { input: 2.5, output: 15, cacheRead: 0.25 },
        { input: 5, output: 22.5, cacheRead: 0.5, abovePromptTokens: 272e3 }
      ]
    },
    {
      id: "gpt-5.4-mini",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-5.4 mini",
      contextWindow: 4e5,
      maxOutput: 128e3,
      capabilities: FRONTIER,
      prices: [{ input: 0.75, output: 4.5, cacheRead: 0.075 }]
    },
    {
      id: "gpt-5.4-nano",
      providerId: "openai",
      family: "openai",
      displayName: "GPT-5.4 nano",
      contextWindow: 4e5,
      maxOutput: 128e3,
      // Takes image input on Chat Completions too (OpenAI's model page lists
      // text and image input; checked live 2026-11-01).
      capabilities: FRONTIER,
      deprecated: { shutdown: "2027-04-01", replacement: "gpt-6-luna" },
      prices: [{ input: 0.2, output: 1.25, cacheRead: 0.02 }]
    },
    // ─── Google Gemini ───────────────────────────────────────────────────────
    // 3.6 Flash is the default (see DEFAULT_MODELS): 3.8 Flash, the newer
    // one, failed every call on 2 Nov 2026.
    {
      id: "gemini-3.6-flash",
      providerId: "gemini",
      family: "gemini",
      displayName: "Gemini 3.6 Flash",
      contextWindow: 1048576,
      maxOutput: 65536,
      capabilities: FRONTIER,
      prices: [
        { input: 0.75, output: 3.75, cacheRead: 0.075 },
        { input: 1.5, output: 7.5, cacheRead: 0.15, from: "2027-01-01" }
      ]
    },
    {
      id: "gemini-3.8-flash",
      providerId: "gemini",
      family: "gemini",
      displayName: "Gemini 3.8 Flash",
      contextWindow: 1048576,
      maxOutput: 65536,
      capabilities: FRONTIER,
      prices: [
        { input: 0.75, output: 3.75, cacheRead: 0.075 },
        { input: 1.5, output: 7.5, cacheRead: 0.15, from: "2027-01-01" }
      ]
    },
    // Gemini 4 (model and pricing pages 2026-12-23; Hydrogen and Helium also
    // live). They always think, whatever budget they get. Carbon's page says
    // 65,536 output tokens, the API's own list 32,768, which is what counts.
    // Writing to the cache costs extra from 12 January 2027; how a reply will
    // report it isn't documented yet, so until then costOf takes it as input.
    {
      id: "gemini-4-carbon",
      providerId: "gemini",
      family: "gemini",
      displayName: "Gemini Carbon",
      contextWindow: 1048576,
      maxOutput: 32768,
      capabilities: FRONTIER,
      prices: [
        { input: 4, output: 20, cacheRead: 0.2 },
        { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, from: "2027-01-12" }
      ]
    },
    {
      id: "gemini-4-neon",
      providerId: "gemini",
      family: "gemini",
      displayName: "Gemini Neon",
      contextWindow: 1048576,
      maxOutput: 65536,
      capabilities: FRONTIER,
      prices: [
        { input: 3, output: 15, cacheRead: 0.15 },
        { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 3.75, from: "2027-01-12" }
      ]
    },
    {
      id: "gemini-helium",
      providerId: "gemini",
      family: "gemini",
      displayName: "Gemini Helium",
      contextWindow: 1048576,
      maxOutput: 65536,
      capabilities: FRONTIER,
      prices: [
        { input: 1.5, output: 7.5, cacheRead: 0.075 },
        { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.875, from: "2027-01-12" }
      ]
    },
    {
      id: "gemini-4-hydrogen",
      providerId: "gemini",
      family: "gemini",
      displayName: "Gemini Hydrogen",
      contextWindow: 1048576,
      maxOutput: 65536,
      capabilities: FRONTIER,
      prices: [
        { input: 1.5, output: 7.5, cacheRead: 0.075 },
        { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.875, from: "2027-01-12" }
      ]
    },
    // Google serves the 2.5 models only to projects that used them before;
    // they are not deprecated, but new projects get an error and should use
    // a 3.x Flash. Their prices are from 2026-11-01: the pricing page has
    // stopped listing them (2026-12-22).
    {
      id: "gemini-2.5-pro",
      providerId: "gemini",
      family: "gemini",
      displayName: "Gemini 2.5 Pro",
      contextWindow: 1048576,
      maxOutput: 65536,
      capabilities: FRONTIER,
      prices: [
        { input: 1.25, output: 10, cacheRead: 0.125 },
        { input: 2.5, output: 15, cacheRead: 0.25, abovePromptTokens: 2e5 }
      ]
    },
    {
      id: "gemini-2.5-flash",
      providerId: "gemini",
      family: "gemini",
      displayName: "Gemini 2.5 Flash",
      contextWindow: 1048576,
      maxOutput: 65536,
      capabilities: FRONTIER,
      prices: [{ input: 0.3, output: 2.5, cacheRead: 0.03 }]
    },
    // ─── Cohere ──────────────────────────────────────────────────────────────
    {
      id: "command-a-03-2025",
      providerId: "cohere",
      family: "cohere",
      displayName: "Command A",
      contextWindow: 256e3,
      maxOutput: 8e3,
      capabilities: {
        ...FRONTIER,
        // Command A does not accept image inputs at the chat API surface, and
        // refuses the `thinking` parameter (400, live 2026-12-22).
        vision: false,
        reasoning: false
      }
    },
    // The two that reason (docs.cohere.com/docs/models and live calls
    // 2026-12-22). Both refuse tool_choice; the Cohere adapter's cohereReasons
    // has the rest. Not the default: with a small max_tokens they can end
    // before the answer, as Claude Sonnet 5.6 does.
    {
      id: "command-a-plus-05-2026",
      providerId: "cohere",
      family: "cohere",
      displayName: "Command A Plus",
      contextWindow: 128e3,
      maxOutput: 64e3,
      capabilities: { ...FRONTIER, toolChoice: false }
    },
    {
      id: "command-a-reasoning-08-2025",
      providerId: "cohere",
      family: "cohere",
      displayName: "Command A Reasoning",
      contextWindow: 256e3,
      maxOutput: 32768,
      capabilities: { ...FRONTIER, toolChoice: false, vision: false }
    }
  ];
  var DEFAULT_MODELS = {
    anthropic: "claude-sonnet-5-5",
    openai: "gpt-5.5",
    gemini: "gemini-3.6-flash",
    cohere: "command-a-03-2025"
  };
  function priceFor(model, at, promptTokens = 0) {
    const day = at.toISOString().slice(0, 10);
    const rows = (getModel(model)?.prices ?? []).filter(
      (p) => (p.from ?? "") <= day && promptTokens > (p.abovePromptTokens ?? -1)
    );
    const newest = rows.reduce((d, p) => (p.from ?? "") > d ? p.from : d, "");
    return rows.filter((p) => (p.from ?? "") === newest).sort((a, b) => (b.abovePromptTokens ?? -1) - (a.abovePromptTokens ?? -1))[0];
  }
  function getModel(id) {
    return MODELS.find((m) => m.id === id);
  }
  function fineTuneBase(id) {
    const m = /^ft:([^:]+)/i.exec(id);
    return m ? m[1].replace(/-\d{4}-\d{2}-\d{2}$/, "") : id;
  }
  function openRouterModel(id) {
    const m = /^(?:anthropic|openai|google|cohere)\/([^/:]+)$/.exec(id);
    if (!m) return void 0;
    const name = m[1].startsWith("claude-") ? m[1].replace(/(\d)\.(\d)/, "$1-$2") : m[1];
    return getModel(name) ?? MODELS.find((e) => e.id.replace(/-\d{8}$/, "") === name);
  }
  function modelAt(model, providerId) {
    return getModel(fineTuneBase(model)) ?? (providerId === "openrouter" ? openRouterModel(model) : void 0);
  }
  function findModel(id) {
    const own2 = getModel(fineTuneBase(id));
    if (own2) return own2;
    const entry = openRouterModel(id);
    return entry?.chatTools === "never" ? void 0 : entry;
  }
  function maxOutputFor(model, providerId) {
    return modelAt(model, providerId)?.maxOutput;
  }
  function capMaxTokens(maxTokens, model, providerId) {
    const cap = maxOutputFor(model, providerId);
    return cap !== void 0 && maxTokens > cap ? cap : maxTokens;
  }
  function modelsForProvider(providerId) {
    return MODELS.filter((m) => m.providerId === providerId);
  }

  // src/translate/types.ts
  var TranslationError = class extends Error {
    code;
    constructor(code, message) {
      super(message);
      this.name = "TranslationError";
      this.code = code;
    }
  };

  // src/translate/adapters/openai-models.ts
  function openAIName(model) {
    return fineTuneBase(model.replace(/^openai\//i, ""));
  }
  function isOpenAIReasoningModel(model) {
    const entry = getModel(model);
    if (entry?.family === "openai") return entry.capabilities.reasoning;
    const id = openAIName(model);
    if (/^o\d/i.test(id)) return true;
    const gpt = /^gpt-(\d+)/i.exec(id);
    return !!gpt && Number(gpt[1]) >= 5;
  }
  function alwaysReasons(model, providerId) {
    if (providerId != null && providerId !== "openai" && providerId !== "azure_openai") return false;
    const id = openAIName(model);
    const m = /^gpt-(\d+)(?:\.(\d+))?-(astra|sol)(?![a-z0-9])/i.exec(id);
    if (!m) return false;
    const major = Number(m[1]);
    const minor = Number(m[2] ?? 0);
    return major > 6 || major === 6 && (m[3].toLowerCase() === "astra" || minor >= 1);
  }
  function reasoningOffForTools(model, providerId) {
    if (providerId != null && providerId !== "openai" && providerId !== "azure_openai") return false;
    if (!chatToolsNeedReasoningOff(model)) return false;
    if (alwaysReasons(model, providerId)) {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        `OpenAI's Chat Completions API doesn't take tools for ${model} (only its Responses API does). Pin this app to a model that does, such as gpt-5.5 or gpt-6-luna.`
      );
    }
    return true;
  }
  function chatToolsNeedReasoningOff(model) {
    const version = /^gpt-(\d+)(?:\.(\d+))?/i.exec(openAIName(model));
    if (!version) return false;
    const major = Number(version[1]);
    return major > 5 || major === 5 && Number(version[2] ?? 0) >= 6;
  }
  var RESPONSES_PROVIDERS = /* @__PURE__ */ new Set(["openai", "azure_openai"]);
  function servesResponses(providerId) {
    return providerId != null && RESPONSES_PROVIDERS.has(providerId);
  }
  function needsResponsesApi(model, providerId, request) {
    if (!servesResponses(providerId)) return false;
    if (/^(?:gpt-|o\d).*-(?:pro|codex)(?![a-z])/i.test(openAIName(model))) return true;
    if (!request.tools || !chatToolsNeedReasoningOff(model)) return false;
    return alwaysReasons(model, providerId) || !request.reasoningOff;
  }
  var VISION_BY_DEFAULT_PROVIDERS = /* @__PURE__ */ new Set(["openai", "azure_openai"]);
  function openAIAcceptsImages(model, dstProviderId) {
    const entry = modelAt(model, dstProviderId);
    if (entry) return entry.capabilities.vision;
    return VISION_BY_DEFAULT_PROVIDERS.has(dstProviderId ?? "openai");
  }

  // src/proxy-utils.ts
  var LOCAL_HTTP_PROVIDERS = /* @__PURE__ */ new Set(["ollama", "lm_studio"]);
  function isLocalServerProvider(providerId) {
    return LOCAL_HTTP_PROVIDERS.has(providerId);
  }
  function isLoopbackHost(hostname) {
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
  }
  function isAllowedProtocol(providerId, u) {
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:" && LOCAL_HTTP_PROVIDERS.has(providerId) && isLoopbackHost(u.hostname)) {
      return true;
    }
    return false;
  }
  function resolveProviderBaseUrl(providerId, overrideBaseUrl) {
    const provider = PROVIDERS[providerId];
    if (!provider) return null;
    if (!provider.requiresCustomBaseUrl) return provider.baseUrl;
    if (!overrideBaseUrl) return null;
    try {
      const base = new URL(overrideBaseUrl);
      if (!isAllowedProtocol(providerId, base)) return null;
      if (base.username || base.password || base.search || base.hash) return null;
      return overrideBaseUrl;
    } catch {
      return null;
    }
  }
  function decodedPath(url) {
    try {
      return decodeURIComponent(new URL(url).pathname);
    } catch {
      return null;
    }
  }
  function isGenerationUrl(url) {
    const path = decodedPath(url);
    if (path === null) return false;
    if (/:(stream)?[Gg]enerateContent$/.test(path)) return true;
    const segments = path.toLowerCase().split("/").filter((s) => s.length > 0);
    return GENERATION_PATH_SUFFIXES.some((suffix) => endsWithSegments(segments, suffix));
  }
  var GENERATION_PATH_SUFFIXES = [
    "chat/completions",
    "completions",
    "responses",
    "responses/compact",
    "messages",
    "chat",
    "complete",
    "generate"
  ].map((s) => s.split("/"));
  var TOKEN_COUNT_PATH_SUFFIXES = ["messages/count_tokens", "responses/input_tokens"].map((s) => s.split("/"));
  function isModelPinnableRequest(url) {
    const segments = (decodedPath(url) ?? "").toLowerCase().split("/").filter((s) => s.length > 0);
    if (endsWithSegments(segments, ["fim", "completions"])) return false;
    return isGenerationUrl(url) || isTokenCountUrl(url);
  }
  function isTokenCountUrl(url) {
    const path = decodedPath(url) ?? "";
    if (/:countTokens$/.test(path)) return true;
    const segments = path.toLowerCase().split("/").filter((s) => s.length > 0);
    return TOKEN_COUNT_PATH_SUFFIXES.some((suffix) => endsWithSegments(segments, suffix));
  }
  function isFreeRequest(method, url) {
    if (method.toUpperCase() === "POST") return isTokenCountUrl(url);
    if (method.toUpperCase() !== "GET") return false;
    const segments = (decodedPath(url) ?? "").toLowerCase().split("/").filter((s) => s.length > 0);
    return segments.at(-1) === "models" || segments.at(-2) === "models";
  }
  function requestedModel({ url, body, bodyEncoding }) {
    const inPath = /\/([^/:]+):[A-Za-z]+$/.exec(decodedPath(url) ?? "");
    if (inPath) return inPath[1];
    if (!body || bodyEncoding) return void 0;
    try {
      const { model } = JSON.parse(body);
      return typeof model === "string" && model ? model : void 0;
    } catch {
      return void 0;
    }
  }
  var POST_PATH_SUFFIXES = [
    "chat/completions",
    "completions",
    "responses",
    "responses/input_tokens",
    "embeddings",
    "moderations",
    "audio/speech",
    "audio/transcriptions",
    "audio/translations",
    "images/generations",
    "images/edits",
    "images/variations",
    "messages",
    "messages/count_tokens",
    "complete",
    "chat",
    "embed",
    "rerank",
    "generate",
    "api/show"
  ].map((s) => s.split("/"));
  function endsWithSegments(segments, suffix) {
    if (suffix.length > segments.length) return false;
    const offset = segments.length - suffix.length;
    return suffix.every((s, i) => segments[offset + i] === s);
  }
  var MAX_BODY_PARSE_SIZE = 10485760;
  function detectRequestCapabilities(body) {
    const empty = {
      tools: false,
      vision: false,
      structuredOutput: false,
      reasoning: false
    };
    if (!body || body.length > MAX_BODY_PARSE_SIZE) return empty;
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return empty;
    }
    const out = { ...empty };
    const input = Array.isArray(parsed.input) ? parsed.input : [];
    if (Array.isArray(parsed.tools) && parsed.tools.length > 0 || input.some((item) => item?.type === "additional_tools")) {
      out.tools = true;
    }
    const rf = parsed.response_format;
    if (rf && typeof rf === "object" && rf.type === "json_schema") {
      out.structuredOutput = true;
    }
    const gc = parsed.generationConfig ?? parsed.generation_config;
    const format = (parsed.output_config ?? parsed.text)?.format;
    if (rf && typeof rf === "object" && rf.type === "json_object" && rf.json_schema != null || gc && typeof gc === "object" && (gc.responseSchema ?? gc.response_schema ?? gc.responseJsonSchema ?? gc.response_json_schema) != null || format && typeof format === "object" && format.type === "json_schema") {
      out.structuredOutput = true;
    }
    if (parsed.thinking != null) {
      out.reasoning = true;
    }
    const messages = Array.isArray(parsed.messages) ? parsed.messages : input;
    if (messages.length > 0) {
      outer: for (const msg of messages) {
        const content = msg?.content;
        if (!Array.isArray(content)) continue;
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          const type = block.type;
          if (type === "image" || type === "image_url" || type === "input_image") {
            out.vision = true;
            break outer;
          }
        }
      }
    }
    return out;
  }
  var CLAUDE_CODE_SYSTEM_PREFIX = "You are Claude Code, Anthropic's official CLI for Claude.";
  function injectClaudeCodeSystemPrompt(body, options) {
    if (!body) return body;
    try {
      const parsed = JSON.parse(body);
      const relocate = options?.relocateExisting === true;
      if (relocate) {
        const originalSystem = extractSystemText(parsed.system);
        parsed.system = CLAUDE_CODE_SYSTEM_PREFIX;
        if (originalSystem && Array.isArray(parsed.messages) && parsed.messages.length > 0) {
          parsed.messages = relocateSystemToFirstUserMessage(
            parsed.messages,
            originalSystem
          );
        }
      } else {
        if (!parsed.system) {
          parsed.system = CLAUDE_CODE_SYSTEM_PREFIX;
        } else if (typeof parsed.system === "string") {
          parsed.system = `${CLAUDE_CODE_SYSTEM_PREFIX}

${parsed.system}`;
        } else if (Array.isArray(parsed.system)) {
          parsed.system = [{ type: "text", text: CLAUDE_CODE_SYSTEM_PREFIX }, ...parsed.system];
        }
      }
      return JSON.stringify(parsed);
    } catch {
      return body;
    }
  }
  function extractSystemText(system) {
    if (!system) return "";
    if (typeof system === "string") return system;
    if (Array.isArray(system)) {
      return system.map((block) => {
        if (typeof block === "string") return block;
        if (block && typeof block === "object" && block.type === "text") {
          return String(block.text ?? "");
        }
        return "";
      }).filter((s) => s.length > 0).join("\n\n");
    }
    return "";
  }
  function relocateSystemToFirstUserMessage(messages, systemText) {
    const wrapped = `<system_context>
${systemText}
</system_context>

`;
    const out = [...messages];
    const first = out[0];
    if (!first || first.role !== "user") return out;
    if (typeof first.content === "string") {
      out[0] = { ...first, content: `${wrapped}${first.content}` };
    } else if (Array.isArray(first.content)) {
      out[0] = {
        ...first,
        content: [{ type: "text", text: wrapped }, ...first.content]
      };
    }
    return out;
  }
  function rewriteToolNamesForClaudeCode(body) {
    if (!body) return { body, toolNameMap: {} };
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return { body, toolNameMap: {} };
    }
    const tools = parsed.tools;
    if (!Array.isArray(tools) || tools.length === 0) {
      return { body, toolNameMap: {} };
    }
    const needsRewrite = tools.some((t) => {
      const name = t?.name;
      return typeof name === "string" && !/^[A-Z][A-Za-z0-9]*$/.test(name);
    });
    if (!needsRewrite) return { body, toolNameMap: {} };
    const forward = {};
    const reverse = {};
    for (const t of tools) {
      const name = t?.name;
      if (typeof name !== "string") continue;
      if (forward[name]) continue;
      const alias = toClaudeCodeToolName(name, new Set(Object.values(forward)));
      forward[name] = alias;
      reverse[alias] = name;
    }
    parsed.tools = tools.map((t) => {
      const tt = t;
      if (typeof tt.name === "string" && forward[tt.name]) {
        return { ...t, name: forward[tt.name] };
      }
      return t;
    });
    const toolChoice = parsed.tool_choice;
    if (toolChoice?.type === "tool" && typeof toolChoice.name === "string" && forward[toolChoice.name]) {
      parsed.tool_choice = { ...toolChoice, name: forward[toolChoice.name] };
    }
    const messages = parsed.messages;
    if (Array.isArray(messages)) {
      for (const msg of messages) {
        const content = msg?.content;
        if (!Array.isArray(content)) continue;
        for (const block of content) {
          const b = block;
          if (b.type === "tool_use" && typeof b.name === "string" && forward[b.name]) {
            b.name = forward[b.name];
          }
        }
      }
    }
    return { body: JSON.stringify(parsed), toolNameMap: reverse };
  }
  function toClaudeCodeToolName(name, taken) {
    let pascal = name.split(/[_\-]/).filter((p) => p.length > 0).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
    if (pascal === name && name.length > 0) {
      pascal = name.charAt(0).toUpperCase() + name.slice(1);
    }
    let candidate = pascal;
    let n = 2;
    while (taken.has(candidate)) {
      candidate = `${pascal}${n}`;
      n++;
    }
    return candidate;
  }
  function rewriteToolNamesInJSONBody(body, toolNameMap) {
    if (Object.keys(toolNameMap).length === 0) return body;
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return body;
    }
    const content = parsed.content;
    if (!Array.isArray(content)) return body;
    let mutated = false;
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const b = block;
      if (b.type === "tool_use" && typeof b.name === "string" && toolNameMap[b.name]) {
        b.name = toolNameMap[b.name];
        mutated = true;
      }
    }
    return mutated ? JSON.stringify(parsed) : body;
  }
  function createToolNameSSERewriter(toolNameMap) {
    if (Object.keys(toolNameMap).length === 0) {
      return {
        process: (chunk) => chunk,
        flush: () => ""
      };
    }
    let buffer = "";
    return {
      process: (chunk) => {
        buffer += chunk;
        let out = "";
        let idx;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, idx + 2);
          buffer = buffer.slice(idx + 2);
          out += rewriteSSEFrame(frame, toolNameMap);
        }
        return out;
      },
      flush: () => {
        const leftover = buffer;
        buffer = "";
        return leftover;
      }
    };
  }
  function rewriteSSEFrame(frame, toolNameMap) {
    const dataMatch = /^data: (.+)$/m.exec(frame);
    if (!dataMatch) return frame;
    const dataLine = dataMatch[1];
    try {
      const data = JSON.parse(dataLine);
      if (data?.type === "content_block_start" && data?.content_block?.type === "tool_use" && typeof data.content_block.name === "string" && toolNameMap[data.content_block.name]) {
        data.content_block.name = toolNameMap[data.content_block.name];
        const rewrittenData = JSON.stringify(data);
        return frame.replace(dataLine, rewrittenData);
      }
    } catch {
    }
    return frame;
  }

  // src/translate/families.ts
  var FAMILY_PROVIDERS = {
    anthropic: /* @__PURE__ */ new Set(["anthropic"]),
    openai: /* @__PURE__ */ new Set([
      "openai",
      "azure_openai",
      "groq",
      "together",
      "deepseek",
      "xai",
      "perplexity",
      "fireworks",
      "openrouter",
      "mistral",
      // Local OpenAI-compatible servers. They work as routing destinations
      // (the credential's loopback base URL is used, see rewriteProxyUrl), but
      // auto-routing never picks them: there is no model routing could name
      // for them (see autoRouteModelFor in routing.ts). Nor does it send a
      // request meant for one to another provider: only a group does that.
      "ollama",
      "lm_studio"
    ]),
    gemini: /* @__PURE__ */ new Set(["gemini"]),
    cohere: /* @__PURE__ */ new Set(["cohere"])
  };
  function familyOf(providerId) {
    for (const family of Object.keys(FAMILY_PROVIDERS)) {
      if (FAMILY_PROVIDERS[family].has(providerId)) return family;
    }
    return null;
  }
  function shouldTranslate(srcProviderId, dstProviderId) {
    const src = familyOf(srcProviderId);
    if (!src || !hasAdapter(src)) return false;
    const dst = familyOf(dstProviderId);
    if (!dst || !hasAdapter(dst)) return false;
    return src !== dst;
  }
  function sameFamily(srcProviderId, dstProviderId) {
    const src = familyOf(srcProviderId);
    if (!src) return false;
    return src === familyOf(dstProviderId);
  }
  function dialectOfRequest(providerId, url) {
    const family = familyOf(providerId);
    if (family !== "openai" || !url || !hasAdapter("openai-responses")) return family;
    return getAdapter("openai-responses").matchesChatEndpoint(url) ? "openai-responses" : family;
  }
  function dialectForDestination(request) {
    const { srcProviderId, dstProviderId, dstModel, url, body } = request;
    const family = familyOf(dstProviderId);
    if (family !== "openai") return family;
    if (dialectOfRequest(srcProviderId, url) === "openai-responses" && (servesResponses(dstProviderId) || srcProviderId === dstProviderId)) {
      return "openai-responses";
    }
    return needsResponsesApi(dstModel, dstProviderId, requestTraits(body)) ? "openai-responses" : family;
  }
  function requestTraits(body) {
    try {
      const parsed = JSON.parse(body ?? "");
      return { tools: Array.isArray(parsed?.tools) && parsed.tools.length > 0, reasoningOff: parsed?.reasoning_effort === "none" };
    } catch {
      return { tools: false, reasoningOff: false };
    }
  }
  function needsTranslation(request) {
    const src = dialectOfRequest(request.srcProviderId, request.url);
    const dst = dialectForDestination(request);
    if (!src || !dst || !hasAdapter(src) || !hasAdapter(dst) || src === dst) return false;
    return !request.url || getAdapter(src).matchesChatEndpoint(request.url);
  }
  function isChatCompletionsEndpoint(family, url) {
    if (!hasAdapter(family)) return false;
    if (family === "openai" && hasAdapter("openai-responses") && getAdapter("openai-responses").matchesChatEndpoint(url)) return true;
    return getAdapter(family).matchesChatEndpoint(url);
  }
  function joinWithoutRepeat(base, path) {
    const start = base.indexOf("/", base.indexOf("://") + 3);
    const own2 = start === -1 ? "" : base.slice(start);
    for (let end = path.lastIndexOf("/"); end > 0; end = path.lastIndexOf("/", end - 1)) {
      if (own2.endsWith(path.slice(0, end))) return `${base}${path.slice(end)}`;
    }
    return `${base}${path}`;
  }
  function rewriteProxyUrl(dstProviderId, model, stream, overrideBaseUrl, dialect) {
    const provider = PROVIDERS[dstProviderId];
    if (!provider) return null;
    const family = familyOf(dstProviderId);
    if (!family || !hasAdapter(family)) return null;
    const rawBase = resolveProviderBaseUrl(dstProviderId, overrideBaseUrl);
    if (!rawBase) return null;
    const base = rawBase.replace(/\/$/, "");
    const responses = dialect === "openai-responses" && family === "openai";
    if (provider.chatPath) {
      const path = responses ? provider.chatPath.replace(/chat\/completions$/, "responses") : provider.chatPath;
      return provider.requiresCustomBaseUrl ? joinWithoutRepeat(base, path) : `${base}${path}`;
    }
    return getAdapter(responses ? dialect : family).buildChatUrl(base, model, stream);
  }

  // src/translate/ir.ts
  function isIRError(x) {
    return x.error != null;
  }

  // src/translate/errors.ts
  var ANTHROPIC_TYPE_STATUS = {
    invalid_request_error: 400,
    authentication_error: 401,
    billing_error: 402,
    permission_error: 403,
    not_found_error: 404,
    conflict_error: 409,
    request_too_large: 413,
    rate_limit_error: 429,
    api_error: 500,
    timeout_error: 504,
    overloaded_error: 529
  };
  var OPENAI_TYPE_STATUS = {
    invalid_request_error: 400,
    insufficient_quota: 429,
    rate_limit_error: 429,
    server_error: 500,
    service_unavailable_error: 503
  };
  var GEMINI_STATUS_HTTP = {
    INVALID_ARGUMENT: 400,
    FAILED_PRECONDITION: 400,
    OUT_OF_RANGE: 400,
    UNAUTHENTICATED: 401,
    PERMISSION_DENIED: 403,
    NOT_FOUND: 404,
    ABORTED: 409,
    ALREADY_EXISTS: 409,
    RESOURCE_EXHAUSTED: 429,
    CANCELLED: 499,
    UNKNOWN: 500,
    INTERNAL: 500,
    DATA_LOSS: 500,
    UNIMPLEMENTED: 501,
    UNAVAILABLE: 503,
    DEADLINE_EXCEEDED: 504
  };
  var GEMINI_HTTP_STATUS = {
    400: "INVALID_ARGUMENT",
    401: "UNAUTHENTICATED",
    403: "PERMISSION_DENIED",
    404: "NOT_FOUND",
    409: "ABORTED",
    429: "RESOURCE_EXHAUSTED",
    499: "CANCELLED",
    500: "INTERNAL",
    501: "UNIMPLEMENTED",
    503: "UNAVAILABLE",
    504: "DEADLINE_EXCEEDED",
    // Anthropic's "overloaded".
    529: "UNAVAILABLE"
  };
  var own = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
  function httpErrorStatus(value) {
    return typeof value === "number" && Number.isInteger(value) && value >= 400 && value <= 599 ? value : void 0;
  }
  function errorStatus(error) {
    const status = httpErrorStatus(error.status);
    if (status !== void 0) return status;
    const type = error.type;
    if (own(ANTHROPIC_TYPE_STATUS, type)) return ANTHROPIC_TYPE_STATUS[type];
    if (own(OPENAI_TYPE_STATUS, type)) return OPENAI_TYPE_STATUS[type];
    if (own(GEMINI_STATUS_HTTP, type)) return GEMINI_STATUS_HTTP[type];
    return void 0;
  }
  function anthropicErrorType(error) {
    const status = errorStatus(error);
    switch (status) {
      case void 0:
        return "api_error";
      case 400:
        return "invalid_request_error";
      case 401:
        return "authentication_error";
      case 402:
        return "billing_error";
      case 403:
        return "permission_error";
      case 404:
        return "not_found_error";
      case 409:
        return "conflict_error";
      case 413:
        return "request_too_large";
      case 429:
        return "rate_limit_error";
      case 504:
        return "timeout_error";
      // A provider out of capacity (Gemini's UNAVAILABLE, OpenAI's
      // server_is_overloaded) is what overloaded_error describes.
      case 503:
      case 529:
        return "overloaded_error";
      default:
        return status < 500 ? "invalid_request_error" : "api_error";
    }
  }
  function openaiErrorType(error) {
    const status = errorStatus(error);
    if (status === void 0) return "server_error";
    if (status === 429) return "rate_limit_error";
    if (status === 503 || status === 529) return "service_unavailable_error";
    return status < 500 ? "invalid_request_error" : "server_error";
  }
  function openaiErrorCode(error) {
    return error.code && !/^\d+$/.test(error.code) ? error.code : null;
  }
  function geminiError(error) {
    const status = errorStatus(error) ?? 500;
    return {
      code: status,
      status: GEMINI_HTTP_STATUS[status] ?? (status < 500 ? "INVALID_ARGUMENT" : "INTERNAL")
    };
  }

  // src/translate/adapters/forced-tool.ts
  function forcedToolInstruction(choice) {
    return choice.type === "tool" ? `You must call the ${choice.name} tool in this response. Start your response with that tool call.` : "You must call one of the provided tools in this response. Start your response with a tool call.";
  }

  // src/translate/adapters/openai.ts
  var CHAT_ENDPOINT = "/v1/chat/completions";
  var openaiAdapter = {
    family: "openai",
    chatEndpoint: CHAT_ENDPOINT,
    matchesChatEndpoint(url) {
      try {
        const u = new URL(url);
        return u.pathname.endsWith("/chat/completions");
      } catch {
        return false;
      }
    },
    buildChatUrl(base) {
      return `${base.replace(/\/$/, "")}${CHAT_ENDPOINT}`;
    },
    parseRequest,
    serializeRequest,
    acceptedStopSequences,
    shapeRequestForModel,
    parseResponse,
    serializeResponse,
    createStreamParser,
    createStreamSerializer
  };
  function parseRequest(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError(
        "INVALID_JSON",
        `OpenAI request body is not valid JSON: ${err.message}`
      );
    }
    const ir = {
      model: parsed.model,
      system: [],
      messages: []
    };
    const conversation = [];
    if (Array.isArray(parsed.messages)) {
      for (const m of parsed.messages) {
        if (m && (m.role === "system" || m.role === "developer")) {
          const text = flattenOpenAIContent(m.content);
          if (text) ir.system.push({ text });
        } else if (m) {
          conversation.push(m);
        }
      }
    }
    ir.messages = translateOpenAIConversationToIR(conversation);
    if (typeof parsed.max_completion_tokens === "number") {
      ir.maxTokens = parsed.max_completion_tokens;
    } else if (typeof parsed.max_tokens === "number") {
      ir.maxTokens = parsed.max_tokens;
    }
    if (typeof parsed.temperature === "number") ir.temperature = parsed.temperature;
    if (typeof parsed.top_p === "number") ir.topP = parsed.top_p;
    if (parsed.stop != null) {
      const raw = Array.isArray(parsed.stop) ? parsed.stop : [parsed.stop];
      const stops = raw.filter((s) => typeof s === "string" && s.length > 0);
      if (stops.length > 0) ir.stopSequences = stops;
    }
    if (typeof parsed.stream === "boolean") ir.stream = parsed.stream;
    if (typeof parsed.user === "string") ir.userId = parsed.user;
    if (typeof parsed.n === "number") ir.n = parsed.n;
    if (parsed.response_format) {
      if (parsed.response_format.type === "json_object") {
        ir.responseFormat = { type: "json" };
      } else if (parsed.response_format.type === "json_schema") {
        const { schema = {}, name, strict } = parsed.response_format.json_schema ?? {};
        ir.responseFormat = {
          type: "json_schema",
          schema,
          ...typeof name === "string" && name ? { name } : {},
          ...typeof strict === "boolean" ? { strict } : {}
        };
      }
    }
    if (Array.isArray(parsed.tools) && parsed.tools.length > 0) {
      ir.tools = parsed.tools.filter((t) => !!t && t.type === "function" && !!t.function).map((t) => ({
        name: t.function.name,
        ...t.function.description ? { description: t.function.description } : {},
        parameters: t.function.parameters ?? { type: "object", properties: {} },
        ...typeof t.function.strict === "boolean" ? { strict: t.function.strict } : {}
      }));
    }
    if (typeof parsed.parallel_tool_calls === "boolean") ir.parallelToolCalls = parsed.parallel_tool_calls;
    const openai = {
      ...typeof parsed.reasoning_effort === "string" ? { reasoningEffort: parsed.reasoning_effort } : {},
      ...typeof parsed.verbosity === "string" ? { verbosity: parsed.verbosity } : {},
      ...typeof parsed.service_tier === "string" ? { serviceTier: parsed.service_tier } : {},
      ...typeof parsed.prompt_cache_key === "string" ? { promptCacheKey: parsed.prompt_cache_key } : {}
    };
    if (Object.keys(openai).length > 0) ir.openai = openai;
    if (parsed.tool_choice !== void 0) {
      if (typeof parsed.tool_choice === "string") {
        switch (parsed.tool_choice) {
          case "auto":
            ir.toolChoice = { type: "auto" };
            break;
          case "required":
            ir.toolChoice = { type: "any" };
            break;
          case "none":
            ir.toolChoice = { type: "none" };
            break;
        }
      } else if (parsed.tool_choice && typeof parsed.tool_choice === "object" && parsed.tool_choice.type === "function" && parsed.tool_choice.function) {
        ir.toolChoice = { type: "tool", name: parsed.tool_choice.function.name };
      }
    }
    return ir;
  }
  function translateOpenAIConversationToIR(messages) {
    const out = [];
    let pendingToolResults = [];
    const flushPending = () => {
      if (pendingToolResults.length === 0) return;
      out.push({ role: "user", content: pendingToolResults });
      pendingToolResults = [];
    };
    for (const m of messages) {
      if (!m || typeof m !== "object") continue;
      switch (m.role) {
        case "tool": {
          pendingToolResults.push({
            type: "tool_result",
            toolUseId: m.tool_call_id,
            content: { kind: "text", text: flattenOpenAIContent(m.content) }
          });
          break;
        }
        case "user": {
          const userBlocks = parseOpenAIUserContent(m.content);
          if (pendingToolResults.length > 0) {
            out.push({ role: "user", content: [...pendingToolResults, ...userBlocks] });
            pendingToolResults = [];
          } else {
            out.push({ role: "user", content: userBlocks });
          }
          break;
        }
        case "assistant": {
          flushPending();
          out.push(parseOpenAIAssistantMessage(m));
          break;
        }
        default:
          break;
      }
    }
    flushPending();
    return out;
  }
  function parseOpenAIUserContent(content) {
    if (typeof content === "string") {
      return content.length > 0 ? [{ type: "text", text: content }] : [];
    }
    if (!Array.isArray(content)) return [];
    const out = [];
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      if (part.type === "text" && typeof part.text === "string") {
        out.push({ type: "text", text: part.text });
      } else if (part.type === "image_url") {
        const url = extractOpenAIImageUrl(part.image_url);
        const source = parseImageUrl(url);
        if (!source) {
          throw new TranslationError(
            "UNSUPPORTED_FEATURE",
            "An image_url that is neither an http(s) URL nor base64 data can't be routed to another provider."
          );
        }
        out.push({ type: "image", source });
      } else if (part.type === "file") {
        const doc = parseOpenAIFilePart(part.file);
        if (doc) out.push(doc);
      } else if (part.type === "input_audio") {
        out.push(parseOpenAIAudioPart(part.input_audio));
      }
    }
    return out;
  }
  var OPENAI_AUDIO_TYPES = { wav: "audio/wav", mp3: "audio/mpeg" };
  function parseOpenAIAudioPart(audio) {
    if (!audio || typeof audio.data !== "string" || !audio.data || typeof audio.format !== "string" || !audio.format) {
      throw new TranslationError("UNSUPPORTED_FEATURE", "An input_audio part needs base64 data and a format.");
    }
    const format = audio.format.toLowerCase();
    return { type: "document", source: { kind: "base64", mediaType: OPENAI_AUDIO_TYPES[format] ?? `audio/${format}`, data: audio.data } };
  }
  function parseOpenAIFilePart(file) {
    if (file && (typeof file.file_data !== "string" || !file.file_data) && typeof file.file_id === "string" && file.file_id) {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        "A file_id names a file in OpenAI's storage, which another provider can't read; send the file inline (file_data)."
      );
    }
    if (!file || typeof file.file_data !== "string" || !file.file_data) return null;
    const title = typeof file.filename === "string" && file.filename ? { title: file.filename } : {};
    const match = /^data:([^;,]+);base64,(.+)$/.exec(file.file_data);
    const source = match ? { kind: "base64", mediaType: match[1], data: match[2] } : { kind: "base64", mediaType: "application/pdf", data: file.file_data };
    return { type: "document", source, ...title };
  }
  function parseOpenAIAssistantMessage(m) {
    const blocks = [];
    const text = flattenOpenAIContent(m.content);
    if (text) blocks.push({ type: "text", text });
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (!tc || tc.type !== "function" || !tc.function) continue;
        let input;
        try {
          input = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          input = { _raw: tc.function.arguments };
        }
        blocks.push({ type: "tool_use", id: tc.id, name: tc.function.name, input });
      }
    }
    return { role: "assistant", content: blocks };
  }
  function flattenOpenAIContent(content) {
    if (content == null) return "";
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.map((p) => {
      if (p && typeof p === "object" && p.type === "text") {
        return p.text ?? "";
      }
      return "";
    }).filter((s) => s.length > 0).join("\n");
  }
  function extractOpenAIImageUrl(image_url) {
    if (typeof image_url === "string") return image_url;
    if (image_url && typeof image_url === "object" && typeof image_url.url === "string") {
      return image_url.url;
    }
    return "";
  }
  function parseImageUrl(url) {
    if (!url) return null;
    if (url.startsWith("data:")) {
      const match = /^data:([^;,]+);base64,(.+)$/.exec(url);
      if (!match) return null;
      return { kind: "base64", mediaType: match[1], data: match[2] };
    }
    if (url.startsWith("http://") || url.startsWith("https://")) {
      return { kind: "url", url };
    }
    return null;
  }
  function serializeRequest(ctx, ir) {
    const out = {
      model: ctx.dstModel,
      messages: []
    };
    if (ir.system.length > 0) {
      const text = ir.system.map((p) => p.text).join("\n\n");
      if (text) out.messages.push({ role: "system", content: text });
    }
    const acceptsImages = openAIAcceptsImages(ctx.dstModel, ctx.dstProviderId);
    for (const msg of ir.messages) {
      for (const wire of serializeMessageToOpenAI(msg, ctx.dstModel, acceptsImages)) {
        out.messages.push(wire);
      }
    }
    const isReasoningDst = isOpenAIReasoningModel(ctx.dstModel);
    const reasoningOff = isReasoningDst && !!ir.tools && ir.tools.length > 0 && reasoningOffForTools(ctx.dstModel, ctx.dstProviderId);
    if (reasoningOff) out.reasoning_effort = "none";
    if (typeof ir.maxTokens === "number") {
      const maxTokens = capMaxTokens(ir.maxTokens, ctx.dstModel, ctx.dstProviderId);
      if (usesMaxCompletionTokens(isReasoningDst, ctx.dstProviderId)) out.max_completion_tokens = maxTokens;
      else out.max_tokens = maxTokens;
    }
    if (typeof ir.temperature === "number" && (!isReasoningDst || reasoningOff)) {
      out.temperature = ir.temperature;
    }
    if (typeof ir.topP === "number" && (!isReasoningDst || reasoningOff)) out.top_p = ir.topP;
    const stops = acceptedStopSequences(ctx, ir.stopSequences ?? []);
    if (stops.length > 0) out.stop = stops;
    if (typeof ir.stream === "boolean") {
      out.stream = ir.stream;
      if (ir.stream) {
        out.stream_options = { include_usage: true };
      }
    }
    if (ir.userId) out.user = ir.userId;
    if (typeof ir.n === "number") out.n = ir.n;
    if (ir.responseFormat?.type === "json") {
      out.response_format = { type: "json_object" };
    } else if (ir.responseFormat?.type === "json_schema") {
      out.response_format = {
        type: "json_schema",
        json_schema: { name: "response", schema: ir.responseFormat.schema }
      };
    }
    if (ir.tools && ir.tools.length > 0) {
      out.tools = ir.tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          ...t.description ? { description: t.description } : {},
          parameters: t.parameters ?? { type: "object", properties: {} }
        }
      }));
    }
    if (ir.toolChoice) {
      switch (ir.toolChoice.type) {
        case "auto":
          out.tool_choice = "auto";
          break;
        case "any":
          out.tool_choice = "required";
          break;
        case "none":
          out.tool_choice = "none";
          break;
        case "tool":
          out.tool_choice = { type: "function", function: { name: ir.toolChoice.name } };
          break;
      }
    }
    return JSON.stringify(out);
  }
  function shapeRequestForModel(body, ctx) {
    for (const key of ["max_tokens", "max_completion_tokens"]) {
      const limit = body[key];
      if (typeof limit === "number") body[key] = capMaxTokens(limit, ctx.dstModel, ctx.dstProviderId);
    }
    if (!isOpenAIReasoningModel(ctx.dstModel)) return;
    if (Array.isArray(body.tools) && body.tools.length > 0 && reasoningOffForTools(ctx.dstModel, ctx.dstProviderId)) {
      body.reasoning_effort = "none";
    }
    if (body.reasoning_effort === "none" && alwaysReasons(ctx.dstModel, ctx.dstProviderId)) {
      delete body.reasoning_effort;
    }
    if (typeof body.max_tokens === "number" && usesMaxCompletionTokens(true, ctx.dstProviderId)) {
      if (typeof body.max_completion_tokens !== "number") body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
    }
    if (body.reasoning_effort !== "none") {
      delete body.temperature;
      delete body.top_p;
      delete body.logprobs;
      delete body.top_logprobs;
    }
  }
  function usesMaxCompletionTokens(isReasoning, providerId) {
    return providerId === "openai" || isReasoning && (providerId == null || providerId === "azure_openai");
  }
  function acceptedStopSequences(ctx, stops) {
    const { dstModel, dstProviderId } = ctx;
    if (dstProviderId != null && dstProviderId !== "openai" && dstProviderId !== "azure_openai") return stops.slice();
    return isOpenAIReasoningModel(dstModel) ? [] : stops.slice(0, 4);
  }
  function serializeMessageToOpenAI(msg, model, acceptsImages) {
    if (msg.role === "user") return serializeUserMessageToOpenAI(msg, model, acceptsImages);
    return serializeAssistantMessageToOpenAI(msg);
  }
  function serializeUserMessageToOpenAI(msg, model, acceptsImages) {
    const out = [];
    const userParts = [];
    const toolAttachments = [];
    for (const block of msg.content) {
      switch (block.type) {
        case "text":
          userParts.push({ type: "text", text: block.text });
          break;
        case "image": {
          const url = irImageSourceToDataUrl(block.source);
          if (url) userParts.push({ type: "image_url", image_url: { url } });
          break;
        }
        case "document":
          userParts.push(irDocumentToOpenAIPart(block));
          break;
        case "tool_result": {
          const attachments = [];
          const omitted = [];
          if (block.content.kind === "blocks") {
            for (const inner of block.content.blocks) {
              if (inner.type === "image") {
                if (acceptsImages) {
                  attachments.push({ type: "image_url", image_url: { url: irImageSourceToDataUrl(inner.source) } });
                } else {
                  omitted.push(`[image omitted: ${model} does not accept images]`);
                }
              } else if (inner.type === "document" && inner.source.kind !== "text") {
                if (!acceptsImages) {
                  omitted.push(`[document omitted: ${model} does not accept files]`);
                } else if (inner.source.kind === "url") {
                  omitted.push("[document omitted: chat completions cannot read a document by URL]");
                } else {
                  attachments.push(irDocumentToOpenAIPart(inner));
                }
              }
            }
          }
          let text = [flattenIRToolResultContent(block.content), ...omitted].filter((t) => t.length > 0).join("\n");
          if (attachments.length > 0) {
            if (!text) text = TOOL_ATTACHMENTS_NOTE;
            toolAttachments.push({ type: "text", text: `Attachments from tool call ${block.toolUseId}:` }, ...attachments);
          }
          out.push({ role: "tool", tool_call_id: block.toolUseId, content: text });
          break;
        }
        // thinking/tool_use inside a user message — drop (invalid for user role)
        default:
          break;
      }
    }
    userParts.unshift(...toolAttachments);
    if (userParts.length > 0) {
      if (userParts.every((p) => p.type === "text")) {
        out.push({
          role: "user",
          content: userParts.map((p) => p.text).join("\n")
        });
      } else {
        out.push({ role: "user", content: userParts });
      }
    }
    return out;
  }
  function serializeAssistantMessageToOpenAI(msg) {
    const textParts = [];
    const toolCalls = [];
    for (const block of msg.content) {
      if (block.type === "text") {
        textParts.push(block.text);
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          type: "function",
          function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) }
        });
      }
    }
    if (textParts.length === 0 && toolCalls.length === 0) return [];
    const content = textParts.length > 0 ? textParts.join("\n") : null;
    const msgOut = { role: "assistant", content };
    if (toolCalls.length > 0) msgOut.tool_calls = toolCalls;
    return [msgOut];
  }
  function irImageSourceToDataUrl(source) {
    if (source.kind === "base64") {
      return `data:${source.mediaType};base64,${source.data}`;
    }
    return source.url;
  }
  var TOOL_ATTACHMENTS_NOTE = "[The tool returned attachments; they follow in the next user message.]";
  function irDocumentToOpenAIPart(doc) {
    const { source } = doc;
    if (source.kind === "text") return { type: "text", text: source.text };
    if (source.kind === "url") {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        "OpenAI chat completions cannot read a document by URL; send it inline."
      );
    }
    if (source.mediaType.startsWith("audio/")) {
      const format = Object.keys(OPENAI_AUDIO_TYPES).find((f) => OPENAI_AUDIO_TYPES[f] === source.mediaType) ?? { "audio/x-wav": "wav", "audio/wave": "wav", "audio/mp3": "mp3" }[source.mediaType];
      if (!format) {
        throw new TranslationError(
          "UNSUPPORTED_FEATURE",
          `OpenAI chat completions takes WAV and MP3 audio only, not ${source.mediaType}.`
        );
      }
      return { type: "input_audio", input_audio: { data: source.data, format } };
    }
    const filename = doc.title ?? (source.mediaType === "application/pdf" ? "document.pdf" : "document");
    return { type: "file", file: { filename, file_data: `data:${source.mediaType};base64,${source.data}` } };
  }
  function flattenIRToolResultContent(content) {
    if (content.kind === "text") return content.text;
    return content.blocks.map((b) => b.type === "text" ? b.text : b.type === "document" && b.source.kind === "text" ? b.source.text : "").filter((s) => s.length > 0).join("\n");
  }
  function parseResponse(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError(
        "INVALID_JSON",
        `OpenAI response body is not valid JSON: ${err.message}`
      );
    }
    if (typeof parsed.error === "string") {
      return {
        error: {
          type: "api_error",
          message: parsed.error,
          ...typeof parsed.code === "string" && parsed.code ? { code: parsed.code } : {}
        }
      };
    }
    if (parsed.error) {
      return {
        error: {
          type: parsed.error.type ?? "api_error",
          message: parsed.error.message ?? "OpenAI API error",
          ...parsed.error.code != null && parsed.error.code !== "" ? { code: String(parsed.error.code) } : {},
          ...typeof parsed.status === "number" ? { status: parsed.status } : {}
        }
      };
    }
    if (!Array.isArray(parsed.choices)) {
      const detail = parsed.message ?? parsed.detail;
      if (detail != null) {
        return {
          error: {
            type: typeof parsed.type === "string" && parsed.type ? parsed.type : "api_error",
            message: typeof detail === "string" ? detail : JSON.stringify(detail)
          }
        };
      }
    }
    const choice = parsed.choices?.[0];
    const message = choice?.message;
    const blocks = [];
    const text = flattenOpenAIContent(message?.content ?? null);
    if (text) blocks.push({ type: "text", text });
    const refusal = typeof message?.refusal === "string" && message.refusal.length > 0 ? message.refusal : null;
    if (refusal && !text) blocks.push({ type: "text", text: refusal });
    if (Array.isArray(message?.tool_calls)) {
      for (const tc of message.tool_calls) {
        if (!tc || tc.type !== "function" || !tc.function) continue;
        let input;
        try {
          input = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          input = { _raw: tc.function.arguments };
        }
        blocks.push({ type: "tool_use", id: tc.id, name: tc.function.name, input });
      }
    }
    return {
      id: parsed.id,
      model: parsed.model,
      content: blocks,
      stopReason: refusal ? "refusal" : mapOpenAIFinishToIR(choice?.finish_reason ?? null),
      stopSequence: null,
      usage: {
        inputTokens: parsed.usage?.prompt_tokens ?? 0,
        outputTokens: parsed.usage?.completion_tokens ?? 0,
        ...cachedPart(parsed.usage?.prompt_tokens_details?.cached_tokens)
      }
    };
  }
  function serializeResponse(ctx, ir) {
    if (isIRError(ir)) {
      return JSON.stringify({
        error: {
          message: ir.error.message,
          type: openaiErrorType(ir.error),
          code: openaiErrorCode(ir.error)
        }
      });
    }
    const textParts = [];
    const toolCalls = [];
    for (const block of ir.content) {
      if (block.type === "text") {
        textParts.push(block.text);
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          type: "function",
          function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) }
        });
      }
    }
    const out = {
      id: ir.id ?? `chatcmpl-${ctx.requestId}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1e3),
      model: ctx.srcModel ?? ir.model ?? ctx.dstModel,
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: textParts.length > 0 ? textParts.join("") : null,
            ...toolCalls.length > 0 ? { tool_calls: toolCalls } : {}
          },
          finish_reason: mapIRStopToOpenAIFinish(ir.stopReason)
        }
      ],
      usage: {
        prompt_tokens: ir.usage.inputTokens,
        completion_tokens: ir.usage.outputTokens,
        total_tokens: ir.usage.inputTokens + ir.usage.outputTokens,
        ...ir.usage.cacheReadTokens ? { prompt_tokens_details: { cached_tokens: ir.usage.cacheReadTokens } } : {}
      }
    };
    return JSON.stringify(out);
  }
  function cachedPart(tokens) {
    return typeof tokens === "number" && tokens > 0 ? { cacheReadTokens: tokens } : {};
  }
  function mapOpenAIFinishToIR(finish) {
    switch (finish) {
      case "stop":
        return "end_turn";
      case "length":
        return "max_tokens";
      case "tool_calls":
      case "function_call":
        return "tool_use";
      case "content_filter":
        return "refusal";
      default:
        return "end_turn";
    }
  }
  function mapIRStopToOpenAIFinish(stop) {
    switch (stop) {
      case "end_turn":
      case "stop_sequence":
      case "other":
        return "stop";
      case "max_tokens":
        return "length";
      case "tool_use":
        return "tool_calls";
      case "refusal":
        return "content_filter";
      case "error":
        return "stop";
    }
  }
  function createStreamParser() {
    const state = {
      buffer: "",
      started: false,
      done: false,
      nextBlockIndex: 0,
      textBlockIndex: null,
      textBlockOpen: false,
      toolCalls: /* @__PURE__ */ new Map(),
      pendingFinish: null,
      sawRefusal: false,
      inputTokens: 0,
      outputTokens: 0,
      cached: {},
      messageId: "",
      model: void 0
    };
    return {
      process(chunk) {
        state.buffer += chunk.replace(/\r/g, "");
        const events = [];
        let idx;
        while ((idx = state.buffer.indexOf("\n\n")) !== -1) {
          const frame = state.buffer.slice(0, idx);
          state.buffer = state.buffer.slice(idx + 2);
          if (state.done) continue;
          processOpenAIFrame(frame, state, events);
        }
        return events;
      },
      flush() {
        if (state.done) return [];
        const events = [];
        closeAllOpenBlocks(state, events);
        if (state.started) {
          events.push({
            type: "message_delta",
            stopReason: finalStopReason(state),
            usage: { inputTokens: state.inputTokens, outputTokens: state.outputTokens, ...state.cached }
          });
          events.push({ type: "message_stop" });
        }
        state.done = true;
        return events;
      }
    };
  }
  function processOpenAIFrame(frame, state, events) {
    const dataLine = extractOpenAIDataLine(frame);
    if (dataLine == null) return;
    if (dataLine === "[DONE]") {
      if (state.done) return;
      closeAllOpenBlocks(state, events);
      if (state.started) {
        events.push({
          type: "message_delta",
          stopReason: finalStopReason(state),
          usage: { inputTokens: state.inputTokens, outputTokens: state.outputTokens, ...state.cached }
        });
        events.push({ type: "message_stop" });
      }
      state.done = true;
      return;
    }
    let data;
    try {
      data = JSON.parse(dataLine);
    } catch {
      return;
    }
    if (data.error) {
      state.done = true;
      events.push({
        type: "error",
        error: {
          type: data.error.type ?? "api_error",
          message: data.error.message ?? "OpenAI stream error",
          ...data.error.code ? { code: data.error.code } : {}
        }
      });
      return;
    }
    if (!state.started) {
      state.started = true;
      if (data.id) state.messageId = data.id;
      if (data.model) state.model = data.model;
      events.push({
        type: "message_start",
        id: state.messageId || `chatcmpl-${data.id ?? ""}`,
        model: state.model,
        usage: {}
      });
    }
    if (data.usage) {
      if (typeof data.usage.prompt_tokens === "number") state.inputTokens = data.usage.prompt_tokens;
      if (typeof data.usage.completion_tokens === "number") state.outputTokens = data.usage.completion_tokens;
      state.cached = cachedPart(data.usage.prompt_tokens_details?.cached_tokens);
    }
    const choice = data.choices?.[0];
    if (!choice) return;
    const delta = choice.delta;
    if (delta) {
      if (typeof delta.content === "string" && delta.content.length > 0) {
        handleTextDelta(state, events, delta.content);
      }
      if (typeof delta.refusal === "string" && delta.refusal.length > 0) {
        handleTextDelta(state, events, delta.refusal);
        state.sawRefusal = true;
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          handleToolCallDelta(state, events, tc);
        }
      }
    }
    if (choice.finish_reason) {
      state.pendingFinish = mapOpenAIFinishToIR(choice.finish_reason);
    }
  }
  function finalStopReason(state) {
    return state.sawRefusal ? "refusal" : state.pendingFinish ?? "end_turn";
  }
  function extractOpenAIDataLine(frame) {
    const lines = frame.split("\n");
    for (const line of lines) {
      if (line.startsWith("data: ")) return line.slice(6);
      if (line.startsWith("data:")) return line.slice(5).trimStart();
    }
    return null;
  }
  function handleTextDelta(state, events, text) {
    if (!state.textBlockOpen) {
      closeAllOpenBlocksExcept(state, events, "text");
      state.textBlockIndex = state.nextBlockIndex++;
      state.textBlockOpen = true;
      events.push({
        type: "content_block_start",
        index: state.textBlockIndex,
        block: { type: "text" }
      });
    }
    events.push({ type: "text_delta", index: state.textBlockIndex, text });
  }
  function handleToolCallDelta(state, events, tc) {
    if (!tc || typeof tc.index !== "number") return;
    let entry = state.toolCalls.get(tc.index);
    if (!entry) {
      entry = {
        blockIndex: -1,
        open: false,
        started: false,
        id: tc.id ?? "",
        name: tc.function?.name ?? ""
      };
      state.toolCalls.set(tc.index, entry);
    } else {
      if (tc.id && !entry.id) entry.id = tc.id;
      if (tc.function?.name && !entry.name) entry.name = tc.function.name;
    }
    if (!entry.started && entry.id && entry.name) {
      closeAllOpenBlocksExcept(state, events, tc.index);
      entry.blockIndex = state.nextBlockIndex++;
      entry.started = true;
      entry.open = true;
      events.push({
        type: "content_block_start",
        index: entry.blockIndex,
        block: { type: "tool_use", id: entry.id, name: entry.name }
      });
    }
    const args = tc.function?.arguments;
    if (typeof args === "string" && args.length > 0 && entry.open) {
      events.push({ type: "tool_input_delta", index: entry.blockIndex, partialJson: args });
    }
  }
  function closeAllOpenBlocks(state, events) {
    if (state.textBlockOpen && state.textBlockIndex != null) {
      events.push({ type: "content_block_stop", index: state.textBlockIndex });
      state.textBlockOpen = false;
    }
    for (const entry of state.toolCalls.values()) {
      if (entry.open) {
        events.push({ type: "content_block_stop", index: entry.blockIndex });
        entry.open = false;
      }
    }
  }
  function closeAllOpenBlocksExcept(state, events, keep) {
    if (keep !== "text" && state.textBlockOpen && state.textBlockIndex != null) {
      events.push({ type: "content_block_stop", index: state.textBlockIndex });
      state.textBlockOpen = false;
    }
    for (const [idx, entry] of state.toolCalls.entries()) {
      if (idx === keep) continue;
      if (entry.open) {
        events.push({ type: "content_block_stop", index: entry.blockIndex });
        entry.open = false;
      }
    }
  }
  function createStreamSerializer(ctx) {
    const state = {
      messageId: `chatcmpl-${ctx.requestId}`,
      model: ctx.srcModel ?? ctx.dstModel,
      created: Math.floor(Date.now() / 1e3),
      toolCallIndices: /* @__PURE__ */ new Map(),
      nextToolCallIndex: 0,
      inputTokens: 0,
      cacheReadTokens: void 0,
      outputTokens: 0,
      done: false
    };
    return {
      process(events) {
        let out = "";
        for (const event of events) {
          out += handleSerializeEvent(event, state, ctx);
        }
        return out;
      },
      flush() {
        if (state.done) return "";
        let out = "";
        out += emitChunk(state, {}, null);
        out += emitUsageChunk(state);
        out += "data: [DONE]\n\n";
        state.done = true;
        return out;
      }
    };
  }
  function handleSerializeEvent(event, state, _ctx) {
    if (state.done) return "";
    switch (event.type) {
      case "message_start": {
        if (event.id) state.messageId = event.id;
        if (typeof event.usage.inputTokens === "number") state.inputTokens = event.usage.inputTokens;
        if (typeof event.usage.cacheReadTokens === "number") state.cacheReadTokens = event.usage.cacheReadTokens;
        if (typeof event.usage.outputTokens === "number") state.outputTokens = event.usage.outputTokens;
        return emitChunk(state, { role: "assistant", content: "" }, null);
      }
      case "content_block_start": {
        if (event.block.type === "tool_use") {
          const toolIndex = state.nextToolCallIndex++;
          state.toolCallIndices.set(event.index, toolIndex);
          return emitChunk(
            state,
            {
              tool_calls: [
                {
                  index: toolIndex,
                  id: event.block.id,
                  type: "function",
                  function: { name: event.block.name, arguments: "" }
                }
              ]
            },
            null
          );
        }
        return "";
      }
      case "text_delta":
        return emitChunk(state, { content: event.text }, null);
      case "tool_input_delta": {
        const toolIndex = state.toolCallIndices.get(event.index);
        if (toolIndex == null) return "";
        return emitChunk(
          state,
          {
            tool_calls: [
              {
                index: toolIndex,
                function: { arguments: event.partialJson }
              }
            ]
          },
          null
        );
      }
      case "thinking_delta":
      case "thinking_signature":
        return "";
      case "content_block_stop":
        return "";
      case "message_delta": {
        if (typeof event.usage?.inputTokens === "number") state.inputTokens = event.usage.inputTokens;
        if (typeof event.usage?.cacheReadTokens === "number") state.cacheReadTokens = event.usage.cacheReadTokens;
        if (typeof event.usage?.outputTokens === "number") state.outputTokens = event.usage.outputTokens;
        const finish = mapIRStopToOpenAIFinish(event.stopReason ?? "end_turn");
        return emitChunk(state, {}, finish);
      }
      case "message_stop": {
        state.done = true;
        let out = emitUsageChunk(state);
        out += "data: [DONE]\n\n";
        return out;
      }
      case "error": {
        state.done = true;
        const errChunk = {
          error: {
            message: event.error.message,
            type: openaiErrorType(event.error),
            code: openaiErrorCode(event.error)
          }
        };
        return `data: ${JSON.stringify(errChunk)}

data: [DONE]

`;
      }
    }
  }
  function emitChunk(state, delta, finish) {
    const chunk = {
      id: state.messageId,
      object: "chat.completion.chunk",
      created: state.created,
      model: state.model,
      choices: [
        {
          index: 0,
          delta,
          finish_reason: finish
        }
      ]
    };
    return `data: ${JSON.stringify(chunk)}

`;
  }
  function emitUsageChunk(state) {
    const chunk = {
      id: state.messageId,
      object: "chat.completion.chunk",
      created: state.created,
      model: state.model,
      choices: [],
      usage: {
        prompt_tokens: state.inputTokens,
        completion_tokens: state.outputTokens,
        total_tokens: state.inputTokens + state.outputTokens,
        ...state.cacheReadTokens ? { prompt_tokens_details: { cached_tokens: state.cacheReadTokens } } : {}
      }
    };
    return `data: ${JSON.stringify(chunk)}

`;
  }

  // src/translate/adapters/openai-responses.ts
  var CHAT_ENDPOINT2 = "/v1/responses";
  var openaiResponsesAdapter = {
    family: "openai",
    dialect: "openai-responses",
    chatEndpoint: CHAT_ENDPOINT2,
    matchesChatEndpoint(url) {
      try {
        return new URL(url).pathname.endsWith("/responses");
      } catch {
        return false;
      }
    },
    buildChatUrl(base) {
      return `${base.replace(/\/$/, "")}${CHAT_ENDPOINT2}`;
    },
    parseRequest: parseRequest2,
    serializeRequest: serializeRequest2,
    // Responses has no stop parameter at all: Byoky ends the reply itself.
    acceptedStopSequences: () => [],
    requestContext,
    shapeRequestForModel: shapeRequestForModel2,
    parseResponse: parseResponse2,
    serializeResponse: serializeResponse2,
    createStreamParser: createStreamParser2,
    createStreamSerializer: createStreamSerializer2
  };
  var OPENAI_REASONING = "byoky:openai:";
  var CLAUDE_REASONING = "byoky:anthropic:";
  function isForeignReasoning(signature) {
    return signature.startsWith(OPENAI_REASONING);
  }
  function signatureFromEncrypted(encrypted) {
    return encrypted.startsWith(CLAUDE_REASONING) ? encrypted.slice(CLAUDE_REASONING.length) : OPENAI_REASONING + encrypted;
  }
  function encryptedFromSignature(signature) {
    return isForeignReasoning(signature) ? signature.slice(OPENAI_REASONING.length) : CLAUDE_REASONING + signature;
  }
  var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
  var str = (v) => typeof v === "string" ? v : "";
  var records = (v) => Array.isArray(v) ? v.filter(isRecord) : [];
  function parseBody(body, what) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError("INVALID_JSON", `OpenAI ${what} body is not valid JSON: ${err.message}`);
    }
    if (!isRecord(parsed)) throw new TranslationError("INVALID_JSON", `OpenAI ${what} body is not a JSON object.`);
    return parsed;
  }
  function shortHash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
    return h.toString(16).padStart(8, "0");
  }
  var parseArguments = (args) => {
    if (typeof args !== "string") return args ?? {};
    try {
      return args ? JSON.parse(args) : {};
    } catch {
      return { _raw: args };
    }
  };
  function unsupported(what, advice) {
    return new TranslationError("UNSUPPORTED_FEATURE", `This app uses ${what}, which exists only at OpenAI, so its request can't go to another provider. ${advice}`);
  }
  var DEFAULT_NAMESPACE = "functions";
  var MAX_TOOL_NAME = 64;
  function flatToolName(namespace, name) {
    const full = namespace && namespace !== DEFAULT_NAMESPACE ? `${namespace.replace(/_+$/, "")}__${name}` : name;
    const flat = full.replace(/[^a-zA-Z0-9_-]/g, "_") || "tool";
    return flat.length <= MAX_TOOL_NAME ? flat : `${flat.slice(0, MAX_TOOL_NAME - 9)}_${shortHash(full)}`;
  }
  var toolKey = (namespace, name) => `${str(namespace) === DEFAULT_NAMESPACE ? "" : str(namespace)}\0${name}`;
  var ANY_OBJECT = { type: "object", properties: {} };
  function withoutEncryption(schema) {
    if (Array.isArray(schema)) return schema.map(withoutEncryption);
    if (!isRecord(schema)) return schema;
    return Object.fromEntries(
      Object.entries(schema).filter(([key, value]) => !(key === "encrypted" && typeof value === "boolean")).map(([key, value]) => [key, withoutEncryption(value)])
    );
  }
  function customToolParameters(tool) {
    const format = isRecord(tool.format) && tool.format.type === "grammar" ? tool.format : void 0;
    const grammar = format && str(format.definition) ? ` It must follow this ${str(format.syntax) || "formal"} grammar:
${str(format.definition).trim()}` : "";
    return {
      type: "object",
      properties: { input: { type: "string", description: `The tool's whole input, as plain text.${grammar}` } },
      required: ["input"],
      additionalProperties: false
    };
  }
  var MAX_USER_LENGTH = 64;
  var OPTIONAL_TOOLS = {
    web_search: "web search",
    web_search_preview: "web search",
    image_generation: "image generation"
  };
  var BUILT_IN_TOOLS = {
    file_search: "OpenAI's file search tool (file_search)",
    code_interpreter: "OpenAI's code interpreter (code_interpreter)",
    mcp: "a remote MCP server that OpenAI connects to (mcp)",
    computer: "OpenAI's computer use tool (computer)",
    computer_use_preview: "OpenAI's computer use tool (computer_use_preview)"
  };
  function declaredTools(request) {
    const tools = [];
    const names = /* @__PURE__ */ new Map();
    const byKey = /* @__PURE__ */ new Map();
    const leftOut = /* @__PURE__ */ new Set();
    const add = (tool, namespace, name, entry, parameters) => {
      const key = toolKey(namespace, name);
      const known = byKey.get(key);
      let flat = known ?? flatToolName(namespace, name);
      for (let n = 2; !known && names.has(flat); n++) flat = `${flatToolName(namespace, name).slice(0, MAX_TOOL_NAME - 4)}_${n}`;
      byKey.set(key, flat);
      names.set(flat, entry);
      const description = str(tool.description);
      const declared = {
        name: flat,
        ...description ? { description } : {},
        parameters,
        ...typeof tool.strict === "boolean" ? { strict: tool.strict } : {}
      };
      const at = tools.findIndex((t) => t.name === flat);
      if (at >= 0) tools[at] = declared;
      else tools.push(declared);
    };
    const walk = (list, namespace) => {
      for (const tool of records(list)) {
        const name = str(tool.name);
        const where = namespace && namespace !== DEFAULT_NAMESPACE ? { namespace } : {};
        switch (tool.type) {
          case "function":
            if (name) add(tool, namespace, name, { name, ...where }, withoutEncryption(tool.parameters ?? ANY_OBJECT));
            break;
          case "custom":
            if (name) add(tool, namespace, name, { name, ...where, kind: "custom" }, customToolParameters(tool));
            break;
          case "namespace":
            walk(tool.tools, name || namespace);
            break;
          case "tool_search":
            if (tool.execution === "client") {
              add(tool, void 0, "tool_search", { name: "tool_search", kind: "tool_search" }, withoutEncryption(tool.parameters ?? ANY_OBJECT));
              break;
            }
            throw unsupported("OpenAI's tool search (tool_search)", "Send the tools themselves instead.");
          default:
            if (OPTIONAL_TOOLS[str(tool.type)]) {
              leftOut.add(OPTIONAL_TOOLS[str(tool.type)]);
              break;
            }
            throw unsupported(
              BUILT_IN_TOOLS[str(tool.type)] ?? `the built-in tool ${str(tool.type) || "(unnamed)"}`,
              "Turn that tool off in the app, or move the app to a group that uses OpenAI."
            );
        }
      }
    };
    walk(request.tools);
    for (const item of records(request.input)) {
      if (item.type === "additional_tools" || item.type === "tool_search_output") walk(item.tools);
    }
    return {
      tools,
      names,
      leftOut,
      flat: (namespace, name) => byKey.get(toolKey(namespace, name)) ?? flatToolName(str(namespace) || void 0, name)
    };
  }
  function requestContext(body) {
    const { names } = declaredTools(parseBody(body, "request"));
    const renamed = [...names].filter(([flat, tool]) => tool.kind || tool.namespace || tool.name !== flat);
    return renamed.length > 0 ? { responsesTools: Object.fromEntries(renamed) } : {};
  }
  function refuseServerState(request) {
    const full = "Send the full conversation in input instead.";
    if (request.previous_response_id != null) throw unsupported("a stored response (previous_response_id)", full);
    if (request.conversation != null) throw unsupported("a stored conversation (conversation)", full);
    if (request.background === true) throw unsupported("background mode (background)", "Leave it out, and stream the reply if it takes long.");
    if (request.prompt != null) throw unsupported("a stored prompt (prompt)", "Send its text in instructions instead.");
  }
  function parseRequest2(body) {
    const request = parseBody(body, "request");
    refuseServerState(request);
    const declared = declaredTools(request);
    const ir = { model: typeof request.model === "string" ? request.model : void 0, system: [], messages: [] };
    if (str(request.instructions)) ir.system.push({ text: str(request.instructions) });
    parseInput(request.input, ir, declared);
    if (declared.leftOut.size > 0) {
      ir.system.push({ text: `Not available in this conversation: ${[...declared.leftOut].join(" and ")}. If the task needs it, say so.` });
    }
    if (typeof request.max_output_tokens === "number") ir.maxTokens = request.max_output_tokens;
    if (typeof request.temperature === "number") ir.temperature = request.temperature;
    if (typeof request.top_p === "number") ir.topP = request.top_p;
    if (typeof request.stream === "boolean") ir.stream = request.stream;
    if (typeof request.parallel_tool_calls === "boolean") ir.parallelToolCalls = request.parallel_tool_calls;
    const user = str(request.safety_identifier) || str(request.user);
    if (user) ir.userId = user;
    const format = isRecord(request.text) ? request.text.format : void 0;
    if (isRecord(format)) {
      if (format.type === "json_object") ir.responseFormat = { type: "json" };
      else if (format.type === "json_schema") ir.responseFormat = { type: "json_schema", schema: format.schema ?? {} };
    }
    if (declared.tools.length > 0) ir.tools = declared.tools;
    parseToolChoice(request.tool_choice, ir, declared);
    return ir;
  }
  function parseToolChoice(choice, ir, declared) {
    if (choice === "auto" || choice === "none") ir.toolChoice = { type: choice };
    else if (choice === "required") ir.toolChoice = { type: "any" };
    else if (isRecord(choice)) {
      if (OPTIONAL_TOOLS[str(choice.type)]) {
        throw unsupported(`a forced ${OPTIONAL_TOOLS[str(choice.type)]} (tool_choice ${str(choice.type)})`, "Move the app to a group that uses OpenAI.");
      }
      if ((choice.type === "function" || choice.type === "custom") && str(choice.name)) {
        ir.toolChoice = { type: "tool", name: declared.flat(choice.namespace, str(choice.name)) };
      } else if (choice.type === "allowed_tools") {
        const allowed = new Set(records(choice.tools).map((t) => declared.flat(t.namespace, str(t.name))));
        ir.tools = ir.tools?.filter((t) => allowed.has(t.name));
        ir.toolChoice = { type: choice.mode === "required" ? "any" : "auto" };
      }
    }
  }
  var PAST_SERVER_CALLS = /* @__PURE__ */ new Set([
    "web_search_call",
    "file_search_call",
    "code_interpreter_call",
    "image_generation_call",
    "mcp_list_tools",
    "mcp_call"
  ]);
  function parseInput(input, ir, declared) {
    if (typeof input === "string") {
      if (input) ir.messages.push({ role: "user", content: [{ type: "text", text: input }] });
      return;
    }
    const push = (role, blocks) => {
      if (blocks.length === 0) return;
      const last = ir.messages[ir.messages.length - 1];
      if (last?.role === role) last.content.push(...blocks);
      else ir.messages.push({ role, content: blocks });
    };
    const pushResult = (block) => {
      const last = ir.messages[ir.messages.length - 1];
      if (last?.role !== "user") return push("user", [block]);
      const after = last.content.reduce((at, b, i) => b.type === "tool_result" ? i + 1 : at, 0);
      last.content.splice(after, 0, block);
    };
    for (const item of records(input)) {
      switch (item.type ?? "message") {
        case "message": {
          if (item.role === "system" || item.role === "developer") {
            const text = parseContent(item.content).map((b) => b.type === "text" ? b.text : "").filter(Boolean).join("\n");
            if (text) ir.system.push({ text });
          } else {
            push(item.role === "assistant" ? "assistant" : "user", parseContent(item.content));
          }
          break;
        }
        case "function_call":
          push("assistant", [{
            type: "tool_use",
            id: str(item.call_id),
            name: declared.flat(item.namespace, str(item.name)),
            input: parseArguments(item.arguments)
          }]);
          break;
        case "custom_tool_call":
          push("assistant", [{
            type: "tool_use",
            id: str(item.call_id),
            name: declared.flat(item.namespace, str(item.name)),
            input: { input: str(item.input) }
          }]);
          break;
        case "tool_search_call":
          push("assistant", [{
            type: "tool_use",
            id: str(item.call_id),
            name: declared.flat(void 0, "tool_search"),
            input: parseArguments(item.arguments)
          }]);
          break;
        case "function_call_output":
        case "custom_tool_call_output":
          pushResult({ type: "tool_result", toolUseId: str(item.call_id), content: parseToolOutput(item.output) });
          break;
        case "tool_search_output": {
          const found = declaredTools({ tools: item.tools }).tools.map((t) => t.name);
          pushResult({
            type: "tool_result",
            toolUseId: str(item.call_id),
            content: { kind: "text", text: found.length > 0 ? `Found and now available: ${found.join(", ")}` : "No tools found." }
          });
          break;
        }
        case "reasoning": {
          const encrypted = str(item.encrypted_content);
          if (!encrypted) break;
          const text = records(item.summary).map((p) => str(p.text)).join("");
          push("assistant", [{ type: "thinking", text, signature: signatureFromEncrypted(encrypted) }]);
          break;
        }
        // One of Codex's agents to another.
        case "agent_message":
          push("user", [{ type: "text", text: `Message from ${str(item.author) || "another agent"}:
${agentMessageText(item)}` }]);
          break;
        case "additional_tools":
          break;
        case "item_reference":
          throw unsupported("a stored item (item_reference)", "Send the item itself instead.");
        default:
          if (PAST_SERVER_CALLS.has(str(item.type))) break;
          throw unsupported(`a conversation item only OpenAI can read (${str(item.type)})`, "Start a new conversation, or move the app to a group that uses OpenAI.");
      }
    }
  }
  var OPENAI_CIPHERTEXT = /^gAAAA[\w-]{20,}={0,2}$/;
  function agentMessageText(item) {
    return records(item.content).map((part) => {
      const text = str(part.text) || str(part.encrypted_content);
      if (part.type === "encrypted_content" && OPENAI_CIPHERTEXT.test(text)) {
        throw unsupported("a message between agents that OpenAI encrypted (agent_message)", "Start a new conversation, or move the app to a group that uses OpenAI.");
      }
      return text;
    }).join("\n");
  }
  function parseContent(content) {
    if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
    const out = [];
    for (const part of records(content)) {
      switch (part.type) {
        case "input_text":
        case "output_text":
        case "text":
          if (str(part.text)) out.push({ type: "text", text: str(part.text) });
          break;
        case "refusal":
          if (str(part.refusal)) out.push({ type: "text", text: str(part.refusal) });
          break;
        case "input_image": {
          const source = parseImageUrl(str(part.image_url));
          if (!source) {
            throw new TranslationError(
              "UNSUPPORTED_FEATURE",
              "An input_image that is neither an http(s) URL nor base64 data (such as a file_id) can't be routed to another provider; send the image inline."
            );
          }
          out.push({ type: "image", source });
          break;
        }
        case "input_file": {
          const doc = parseFile(part);
          if (doc) out.push(doc);
          break;
        }
        default:
          throw new TranslationError("UNSUPPORTED_FEATURE", `A content part of type ${str(part.type) || "(none)"} can't be routed to another provider.`);
      }
    }
    return out;
  }
  function parseFile(part) {
    const url = str(part.file_url);
    if (url && !str(part.file_data)) {
      return { type: "document", source: { kind: "url", url }, ...str(part.filename) ? { title: str(part.filename) } : {} };
    }
    return parseOpenAIFilePart(part);
  }
  function parseToolOutput(output) {
    if (Array.isArray(output)) return { kind: "blocks", blocks: parseContent(output) };
    return { kind: "text", text: typeof output === "string" ? output : JSON.stringify(output ?? "") };
  }
  var MIN_OUTPUT_TOKENS = 16;
  var callId = (id) => id.length <= 64 ? id : `${id.slice(0, 55)}_${shortHash(id)}`;
  function serializeRequest2(ctx, ir) {
    if (typeof ir.n === "number" && ir.n > 1) {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        `OpenAI serves this request to ${ctx.dstModel} only on its Responses API, which writes one reply per request (n > 1 isn't possible there).`
      );
    }
    const reasons = isOpenAIReasoningModel(ctx.dstModel);
    const acceptsImages = openAIAcceptsImages(ctx.dstModel, ctx.dstProviderId);
    const instructions = ir.system.map((p) => p.text).filter(Boolean).join("\n\n");
    const shared = ir.openai ?? {};
    const out = {
      model: ctx.dstModel,
      input: ir.messages.flatMap((m) => m.role === "user" ? userItems(m, ctx.dstModel, acceptsImages) : assistantItems(m)),
      // Never kept at OpenAI; the reasoning comes back encrypted instead.
      store: false
    };
    if (instructions) out.instructions = instructions;
    if (reasons) out.include = ["reasoning.encrypted_content"];
    if (typeof ir.maxTokens === "number") {
      out.max_output_tokens = Math.max(MIN_OUTPUT_TOKENS, capMaxTokens(ir.maxTokens, ctx.dstModel, ctx.dstProviderId));
    }
    const effort = shared.reasoningEffort;
    if (reasons && effort && !(effort === "none" && alwaysReasons(ctx.dstModel, ctx.dstProviderId))) out.reasoning = { effort };
    if (!reasons) {
      if (typeof ir.temperature === "number") out.temperature = ir.temperature;
      if (typeof ir.topP === "number") out.top_p = ir.topP;
    }
    if (typeof ir.stream === "boolean") out.stream = ir.stream;
    if (ir.userId && ir.userId.length <= MAX_USER_LENGTH) out.user = ir.userId;
    if (shared.serviceTier) out.service_tier = shared.serviceTier;
    if (shared.promptCacheKey) out.prompt_cache_key = shared.promptCacheKey;
    const text = {};
    if (shared.verbosity) text.verbosity = shared.verbosity;
    if (ir.responseFormat?.type === "json") {
      text.format = { type: "json_object" };
    } else if (ir.responseFormat?.type === "json_schema") {
      const { schema, name, strict } = ir.responseFormat;
      text.format = { type: "json_schema", name: name ?? "response", schema, strict: strict ?? false };
    }
    if (Object.keys(text).length > 0) out.text = text;
    if (ir.tools && ir.tools.length > 0) {
      out.tools = ir.tools.map((t) => ({
        type: "function",
        name: t.name,
        ...t.description ? { description: t.description } : {},
        parameters: t.parameters ?? ANY_OBJECT,
        // Strict unless told otherwise here, which would rewrite the schema.
        strict: t.strict ?? false
      }));
      if (typeof ir.parallelToolCalls === "boolean") out.parallel_tool_calls = ir.parallelToolCalls;
    }
    if (ir.toolChoice) {
      const choice = ir.toolChoice;
      out.tool_choice = choice.type === "tool" ? { type: "function", name: choice.name } : choice.type === "any" ? "required" : choice.type;
    }
    return JSON.stringify(out);
  }
  function userItems(msg, model, acceptsImages) {
    const results = [];
    const parts = [];
    for (const block of msg.content) {
      if (block.type === "text") parts.push({ type: "input_text", text: block.text });
      else if (block.type === "image") parts.push({ type: "input_image", image_url: irImageSourceToDataUrl(block.source) });
      else if (block.type === "document") parts.push(documentPart(block));
      else if (block.type === "tool_result") {
        results.push({ type: "function_call_output", call_id: callId(block.toolUseId), output: toolOutput(block.content, model, acceptsImages) });
      }
    }
    if (parts.length > 0) results.push({ role: "user", content: parts });
    return results;
  }
  function documentPart(doc) {
    const { source } = doc;
    if (source.kind === "text") return { type: "input_text", text: source.text };
    if (source.kind === "url") return { type: "input_file", file_url: source.url };
    if (source.mediaType.startsWith("audio/")) {
      throw new TranslationError("UNSUPPORTED_FEATURE", "OpenAI's Responses API takes no audio input, and it is the only one that serves this request.");
    }
    return {
      type: "input_file",
      filename: doc.title ?? (source.mediaType === "application/pdf" ? "document.pdf" : "document"),
      file_data: `data:${source.mediaType};base64,${source.data}`
    };
  }
  function toolOutput(content, model, acceptsImages) {
    if (content.kind === "text") return content.text;
    const parts = content.blocks.flatMap((block) => {
      if (block.type === "text") return [{ type: "input_text", text: block.text }];
      if (block.type === "image") {
        return acceptsImages ? [{ type: "input_image", image_url: irImageSourceToDataUrl(block.source) }] : [{ type: "input_text", text: `[image omitted: ${model} does not accept images]` }];
      }
      if (block.type !== "document") return [];
      if (block.source.kind !== "text" && !acceptsImages) return [{ type: "input_text", text: `[document omitted: ${model} does not accept files]` }];
      return [documentPart(block)];
    });
    return parts.every((p) => p.type === "input_text") ? parts.map((p) => p.text).join("\n") : parts;
  }
  function assistantItems(msg) {
    const out = [];
    for (const block of msg.content) {
      if (block.type === "text") {
        if (block.text) out.push({ role: "assistant", content: block.text });
      } else if (block.type === "tool_use") {
        out.push({ type: "function_call", call_id: callId(block.id), name: block.name, arguments: JSON.stringify(block.input ?? {}) });
      } else if (block.type === "thinking" && block.signature && isForeignReasoning(block.signature)) {
        out.push({ type: "reasoning", summary: [], encrypted_content: encryptedFromSignature(block.signature) });
      }
    }
    return out;
  }
  function shapeRequestForModel2(body, ctx) {
    if (typeof body.max_output_tokens === "number") {
      body.max_output_tokens = capMaxTokens(body.max_output_tokens, ctx.dstModel, ctx.dstProviderId);
    }
    if (!isOpenAIReasoningModel(ctx.dstModel)) {
      delete body.reasoning;
      return;
    }
    const reasoning = isRecord(body.reasoning) ? body.reasoning : void 0;
    if (reasoning?.effort === "none" && alwaysReasons(ctx.dstModel, ctx.dstProviderId)) delete reasoning.effort;
    if (reasoning?.effort !== "none") {
      delete body.temperature;
      delete body.top_p;
      delete body.top_logprobs;
    }
  }
  function parseUsage(usage) {
    const u = isRecord(usage) ? usage : {};
    return {
      inputTokens: typeof u.input_tokens === "number" ? u.input_tokens : 0,
      outputTokens: typeof u.output_tokens === "number" ? u.output_tokens : 0,
      ...cachedPart(isRecord(u.input_tokens_details) ? u.input_tokens_details.cached_tokens : void 0)
    };
  }
  function parseError(error, status) {
    return {
      error: {
        type: str(error.type) || "api_error",
        message: str(error.message) || "OpenAI API error",
        ...error.code != null && error.code !== "" ? { code: String(error.code) } : {},
        ...typeof status === "number" ? { status } : {}
      }
    };
  }
  function stopReasonOf(response, called, refused) {
    if (response.status === "incomplete") {
      const reason = isRecord(response.incomplete_details) ? response.incomplete_details.reason : void 0;
      return reason === "content_filter" ? "refusal" : "max_tokens";
    }
    if (refused) return "refusal";
    return called ? "tool_use" : "end_turn";
  }
  function parseResponse2(body) {
    const response = parseBody(body, "response");
    if (isRecord(response.error)) return parseError(response.error, response.status);
    if (typeof response.error === "string") return parseError({ message: response.error });
    if (!Array.isArray(response.output) && response.message != null) return parseError({ message: str(response.message) || JSON.stringify(response.message) });
    const content = [];
    let called = false;
    let refused = false;
    for (const item of records(response.output)) {
      if (item.type === "message") {
        for (const part of records(item.content)) {
          if (part.type === "refusal") refused = true;
          const text = part.type === "refusal" ? str(part.refusal) : str(part.text);
          if (text) content.push({ type: "text", text });
        }
      } else if (item.type === "function_call") {
        called = true;
        content.push({ type: "tool_use", id: str(item.call_id), name: str(item.name), input: parseArguments(item.arguments) });
      } else if (item.type === "reasoning") {
        const text = records(item.summary).map((p) => str(p.text)).join("\n\n");
        const encrypted = str(item.encrypted_content);
        if (text || encrypted) content.push({ type: "thinking", text, ...encrypted ? { signature: signatureFromEncrypted(encrypted) } : {} });
      }
    }
    return {
      id: str(response.id) || void 0,
      model: str(response.model) || void 0,
      content,
      stopReason: stopReasonOf(response, called, refused),
      stopSequence: null,
      usage: parseUsage(response.usage)
    };
  }
  function outputItem(ctx, block, index) {
    const suffix = `${ctx.requestId}_${index}`;
    if (block.type === "text") {
      return {
        id: `msg_${suffix}`,
        type: "message",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text: block.text, annotations: [], logprobs: [] }]
      };
    }
    if (block.type === "thinking") {
      return {
        id: `rs_${suffix}`,
        type: "reasoning",
        summary: block.text ? [{ type: "summary_text", text: block.text }] : [],
        encrypted_content: block.signature ? encryptedFromSignature(block.signature) : null
      };
    }
    const tool = ctx.responsesTools && Object.prototype.hasOwnProperty.call(ctx.responsesTools, block.name) ? ctx.responsesTools[block.name] : void 0;
    const named = { name: tool?.name ?? block.name, ...tool?.namespace ? { namespace: tool.namespace } : {} };
    if (tool?.kind === "custom") {
      return { id: `ctc_${suffix}`, type: "custom_tool_call", status: "completed", call_id: block.id, ...named, input: customToolInput(block.input) };
    }
    if (tool?.kind === "tool_search") {
      return { id: `tsc_${suffix}`, type: "tool_search_call", status: "completed", call_id: block.id, execution: "client", arguments: block.input ?? {} };
    }
    return { id: `fc_${suffix}`, type: "function_call", status: "completed", call_id: block.id, ...named, arguments: JSON.stringify(block.input ?? {}) };
  }
  function customToolInput(input) {
    if (typeof input === "string") return input;
    if (isRecord(input)) {
      if (typeof input.input === "string") return input.input;
      if (typeof input._raw === "string") return input._raw;
    }
    return JSON.stringify(input ?? {});
  }
  function responseObject(ctx, id, model, createdAt, more) {
    return {
      id,
      object: "response",
      created_at: createdAt,
      status: "in_progress",
      background: false,
      error: null,
      incomplete_details: null,
      instructions: null,
      max_output_tokens: null,
      model,
      output: [],
      parallel_tool_calls: true,
      previous_response_id: null,
      reasoning: { effort: null, summary: null },
      store: false,
      temperature: null,
      text: { format: { type: "text" } },
      tool_choice: "auto",
      tools: [],
      top_p: null,
      truncation: "disabled",
      usage: null,
      user: null,
      metadata: {},
      ...more
    };
  }
  function usageObject(usage) {
    return {
      input_tokens: usage.inputTokens,
      input_tokens_details: { cached_tokens: usage.cacheReadTokens ?? 0 },
      output_tokens: usage.outputTokens,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: usage.inputTokens + usage.outputTokens
    };
  }
  function endOf(stop) {
    if (stop === "max_tokens") return { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } };
    if (stop === "refusal") return { status: "incomplete", incomplete_details: { reason: "content_filter" } };
    return { status: "completed", incomplete_details: null };
  }
  var now = () => Math.floor(Date.now() / 1e3);
  function serializeResponse2(ctx, ir) {
    if (isIRError(ir)) {
      return JSON.stringify({
        error: { message: ir.error.message, type: openaiErrorType(ir.error), param: null, code: openaiErrorCode(ir.error) }
      });
    }
    return JSON.stringify(responseObject(ctx, `resp_${ctx.requestId}`, ctx.srcModel ?? ir.model ?? ctx.dstModel, now(), {
      ...endOf(ir.stopReason),
      output: ir.content.map((block, i) => outputItem(ctx, block, i)),
      usage: usageObject(ir.usage)
    }));
  }
  function createStreamParser2() {
    let buffer = "";
    let started = false;
    let done = false;
    let called = false;
    let refused = false;
    let nextIndex = 0;
    const open = /* @__PURE__ */ new Map();
    const itemKey = (data) => `${data.output_index ?? str(data.item_id)}`;
    const textKey = (data) => `${itemKey(data)}/${data.content_index ?? 0}`;
    function start(key, block, out) {
      let entry = open.get(key);
      if (!entry) {
        entry = { index: nextIndex++, wrote: false };
        open.set(key, entry);
        out.push({ type: "content_block_start", index: entry.index, block });
      }
      return entry;
    }
    function stop(key, out) {
      const entry = open.get(key);
      if (!entry) return;
      open.delete(key);
      out.push({ type: "content_block_stop", index: entry.index });
    }
    function ensureStarted(response, out) {
      if (started) return;
      started = true;
      const r = isRecord(response) ? response : {};
      out.push({ type: "message_start", id: str(r.id), model: str(r.model) || void 0, usage: {} });
    }
    function onEvent(data, out) {
      const item = isRecord(data.item) ? data.item : {};
      switch (data.type) {
        case "response.created":
        case "response.in_progress":
          ensureStarted(data.response, out);
          return;
        case "response.output_item.added":
          ensureStarted(void 0, out);
          if (item.type === "function_call") {
            called = true;
            start(itemKey(data), { type: "tool_use", id: str(item.call_id), name: str(item.name) }, out);
          }
          return;
        case "response.output_text.delta":
        case "response.refusal.delta": {
          if (data.type === "response.refusal.delta") refused = true;
          const text = str(data.delta);
          if (text) out.push({ type: "text_delta", index: start(textKey(data), { type: "text" }, out).index, text });
          return;
        }
        case "response.function_call_arguments.delta": {
          const entry = open.get(itemKey(data));
          const partialJson = str(data.delta);
          if (!entry || !partialJson) return;
          entry.wrote = true;
          out.push({ type: "tool_input_delta", index: entry.index, partialJson });
          return;
        }
        case "response.reasoning_summary_text.delta": {
          const text = str(data.delta);
          if (!text) return;
          const entry = start(itemKey(data), { type: "thinking" }, out);
          out.push({ type: "thinking_delta", index: entry.index, text });
          entry.wrote = true;
          return;
        }
        case "response.reasoning_summary_part.added": {
          const entry = open.get(itemKey(data));
          if (entry?.wrote) out.push({ type: "thinking_delta", index: entry.index, text: "\n\n" });
          return;
        }
        case "response.content_part.done":
          stop(textKey(data), out);
          return;
        case "response.output_item.done": {
          const key = itemKey(data);
          if (item.type === "function_call") {
            const entry = start(key, { type: "tool_use", id: str(item.call_id), name: str(item.name) }, out);
            called = true;
            if (!entry.wrote && str(item.arguments)) out.push({ type: "tool_input_delta", index: entry.index, partialJson: str(item.arguments) });
          } else if (item.type === "reasoning" && str(item.encrypted_content)) {
            const { index } = start(key, { type: "thinking" }, out);
            out.push({ type: "thinking_signature", index, signature: signatureFromEncrypted(str(item.encrypted_content)) });
          }
          for (const other of [...open.keys()]) if (other === key || other.startsWith(`${key}/`)) stop(other, out);
          return;
        }
        case "response.completed":
        case "response.incomplete": {
          const response = isRecord(data.response) ? data.response : {};
          ensureStarted(response, out);
          for (const key of [...open.keys()]) stop(key, out);
          const status = data.type === "response.incomplete" ? "incomplete" : response.status;
          out.push({ type: "message_delta", stopReason: stopReasonOf({ ...response, status }, called, refused), usage: parseUsage(response.usage) });
          out.push({ type: "message_stop" });
          done = true;
          return;
        }
        case "response.failed": {
          const response = isRecord(data.response) ? data.response : {};
          done = true;
          out.push({ type: "error", ...parseError(isRecord(response.error) ? response.error : {}) });
          return;
        }
        case "error":
          done = true;
          out.push({ type: "error", ...parseError(isRecord(data.error) ? data.error : data) });
          return;
        default:
          return;
      }
    }
    return {
      process(chunk) {
        buffer += chunk.replace(/\r/g, "");
        const out = [];
        let end;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (done) continue;
          const line = frame.split("\n").find((l) => l.startsWith("data:"));
          if (!line) continue;
          let data;
          try {
            data = JSON.parse(line.slice(5));
          } catch {
            continue;
          }
          if (!isRecord(data)) continue;
          onEvent(data.type === void 0 && isRecord(data.error) ? { ...data, type: "error" } : data, out);
        }
        return out;
      },
      // A stream that ended early: the app's side closes what is open.
      flush: () => []
    };
  }
  function createStreamSerializer2(ctx) {
    const id = `resp_${ctx.requestId}`;
    const createdAt = now();
    let model = ctx.srcModel ?? ctx.dstModel;
    let sequence = 0;
    let started = false;
    let done = false;
    let stop = "end_turn";
    const usage = { inputTokens: 0, outputTokens: 0 };
    const output = [];
    const open = /* @__PURE__ */ new Map();
    const emit = (type, data) => `event: ${type}
data: ${JSON.stringify({ type, sequence_number: sequence++, ...data })}

`;
    const response = (more) => responseObject(ctx, id, model, createdAt, more);
    function begin() {
      if (started) return "";
      started = true;
      return emit("response.created", { response: response({}) }) + emit("response.in_progress", { response: response({}) });
    }
    function onStart(event) {
      const at = output.length;
      const block = event.block.type === "tool_use" ? { type: "tool_use", id: event.block.id, name: event.block.name, input: {} } : { type: event.block.type, text: "" };
      const whole = outputItem(ctx, block, at);
      const item = { ...whole, ...whole.type === "reasoning" ? {} : { status: "in_progress" } };
      if (item.type === "message") item.content = [];
      if (item.type === "function_call") item.arguments = "";
      if (item.type === "custom_tool_call") item.input = "";
      output.push(item);
      open.set(event.index, { at, block, item, text: "" });
      let out = emit("response.output_item.added", { output_index: at, item });
      if (item.type === "message") {
        out += emit("response.content_part.added", {
          item_id: item.id,
          output_index: at,
          content_index: 0,
          part: { type: "output_text", text: "", annotations: [], logprobs: [] }
        });
      }
      return out;
    }
    function onStop(index) {
      const entry = open.get(index);
      if (!entry) return "";
      open.delete(index);
      const { at, block, text } = entry;
      if (block.type === "tool_use") block.input = parseArguments(text);
      else block.text = text;
      const item = outputItem(ctx, block, at);
      if (item.type === "function_call" && text) item.arguments = text;
      output[at] = item;
      const where = { item_id: item.id, output_index: at };
      let out = "";
      if (item.type === "message") {
        const part = item.content[0];
        out += emit("response.output_text.done", { ...where, content_index: 0, text, logprobs: [] });
        out += emit("response.content_part.done", { ...where, content_index: 0, part });
      } else if (item.type === "function_call") {
        out += emit("response.function_call_arguments.done", { ...where, name: item.name, arguments: item.arguments });
      } else if (item.type === "custom_tool_call") {
        if (item.input) out += emit("response.custom_tool_call_input.delta", { ...where, delta: item.input });
        out += emit("response.custom_tool_call_input.done", { ...where, input: item.input });
      } else if (item.type === "reasoning" && text) {
        out += emit("response.reasoning_summary_text.done", { ...where, summary_index: 0, text });
        out += emit("response.reasoning_summary_part.done", { ...where, summary_index: 0, part: { type: "summary_text", text } });
      }
      return out + emit("response.output_item.done", { output_index: at, item });
    }
    function onDelta(index, delta) {
      const entry = open.get(index);
      if (!entry || !delta) return "";
      const first = entry.text === "";
      entry.text += delta;
      const where = { item_id: entry.item.id, output_index: entry.at };
      switch (entry.item.type) {
        case "message":
          return emit("response.output_text.delta", { ...where, content_index: 0, delta, logprobs: [] });
        case "function_call":
          return emit("response.function_call_arguments.delta", { ...where, delta });
        case "reasoning":
          return (first ? emit("response.reasoning_summary_part.added", { ...where, summary_index: 0, part: { type: "summary_text", text: "" } }) : "") + emit("response.reasoning_summary_text.delta", { ...where, summary_index: 0, delta });
        default:
          return "";
      }
    }
    function fail(error) {
      done = true;
      return begin() + emit("response.failed", { response: response({ status: "failed", error, output: output.filter((i) => i.status !== "in_progress") }) });
    }
    function onEvent(event) {
      switch (event.type) {
        case "message_start":
          if (ctx.srcModel == null && event.model) model = event.model;
          Object.assign(usage, event.usage);
          return begin();
        case "content_block_start":
          return begin() + onStart(event);
        case "text_delta":
        case "thinking_delta":
          return onDelta(event.index, event.text);
        case "tool_input_delta":
          return onDelta(event.index, event.partialJson);
        case "thinking_signature": {
          const block = open.get(event.index)?.block;
          if (block?.type === "thinking") block.signature = event.signature;
          return "";
        }
        case "content_block_stop":
          return onStop(event.index);
        case "message_delta":
          if (event.stopReason) stop = event.stopReason;
          Object.assign(usage, event.usage);
          return "";
        case "message_stop": {
          let out = begin();
          for (const index of [...open.keys()]) out += onStop(index);
          done = true;
          const end = endOf(stop);
          return out + emit(`response.${end.status}`, { response: response({ ...end, output, usage: usageObject(usage) }) });
        }
        case "error":
          return fail({ code: openaiErrorCode(event.error) ?? openaiErrorType(event.error), message: event.error.message });
      }
    }
    return {
      process(events) {
        let out = "";
        for (const event of events) if (!done) out += onEvent(event);
        return out;
      },
      // The provider's stream broke off: say so, rather than pass half an
      // answer off as a whole one. Clients such as Codex then try again.
      flush: () => done ? "" : fail({ code: "server_error", message: "The provider ended its reply early." })
    };
  }

  // src/translate/adapters/anthropic.ts
  var CHAT_ENDPOINT3 = "/v1/messages";
  var anthropicAdapter = {
    family: "anthropic",
    chatEndpoint: CHAT_ENDPOINT3,
    matchesChatEndpoint(url) {
      try {
        const u = new URL(url);
        return u.pathname === CHAT_ENDPOINT3 || u.pathname.endsWith(CHAT_ENDPOINT3);
      } catch {
        return false;
      }
    },
    buildChatUrl(base) {
      return `${base.replace(/\/$/, "")}${CHAT_ENDPOINT3}`;
    },
    parseRequest: parseRequest3,
    serializeRequest: serializeRequest3,
    acceptedStopSequences: acceptedStopSequences2,
    shapeRequestForModel: shapeRequestForModel3,
    recognizesModel,
    parseResponse: parseResponse3,
    serializeResponse: serializeResponse3,
    createStreamParser: createStreamParser3,
    createStreamSerializer: createStreamSerializer3
  };
  function promptUsage(usage) {
    const read = usage?.cache_read_input_tokens ?? 0;
    return {
      inputTokens: (usage?.input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0) + read,
      ...read > 0 ? { cacheReadTokens: read } : {}
    };
  }
  function anthropicPromptUsage(usage) {
    const read = Math.min(usage.cacheReadTokens ?? 0, usage.inputTokens);
    return { input_tokens: usage.inputTokens - read, ...read > 0 ? { cache_read_input_tokens: read } : {} };
  }
  function parseRequest3(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError(
        "INVALID_JSON",
        `Anthropic request body is not valid JSON: ${err.message}`
      );
    }
    const ir = {
      model: parsed.model,
      system: parseSystem(parsed.system),
      messages: Array.isArray(parsed.messages) ? parsed.messages.map(parseAnthropicMessage).filter((m) => m != null) : []
    };
    if (typeof parsed.max_tokens === "number") ir.maxTokens = parsed.max_tokens;
    if (typeof parsed.temperature === "number") ir.temperature = parsed.temperature;
    if (typeof parsed.top_p === "number") ir.topP = parsed.top_p;
    if (typeof parsed.top_k === "number") ir.topK = parsed.top_k;
    if (Array.isArray(parsed.stop_sequences) && parsed.stop_sequences.length > 0) {
      ir.stopSequences = parsed.stop_sequences.slice();
    }
    if (typeof parsed.stream === "boolean") ir.stream = parsed.stream;
    if (parsed.metadata && typeof parsed.metadata.user_id === "string") {
      ir.userId = parsed.metadata.user_id;
    }
    if (Array.isArray(parsed.tools) && parsed.tools.length > 0) {
      ir.tools = parsed.tools.map((t) => ({
        name: t.name,
        ...t.description ? { description: t.description } : {},
        parameters: t.input_schema ?? { type: "object", properties: {} }
      }));
    }
    if (parsed.tool_choice) {
      switch (parsed.tool_choice.type) {
        case "auto":
          ir.toolChoice = { type: "auto" };
          break;
        case "any":
          ir.toolChoice = { type: "any" };
          break;
        case "none":
          ir.toolChoice = { type: "none" };
          break;
        case "tool":
          ir.toolChoice = { type: "tool", name: parsed.tool_choice.name };
          break;
      }
    }
    if (parsed.thinking && parsed.thinking.type === "enabled") {
      ir.thinking = {
        enabled: true,
        ...typeof parsed.thinking.budget_tokens === "number" ? { budgetTokens: parsed.thinking.budget_tokens } : {}
      };
    }
    const format = parsed.output_config?.format ?? parsed.output_format;
    if (isRecord2(format) && format.type === "json_schema" && isRecord2(format.schema)) {
      ir.responseFormat = { type: "json_schema", schema: format.schema };
    }
    return ir;
  }
  function parseSystem(system) {
    if (!system) return [];
    if (typeof system === "string") {
      return system.length > 0 ? [{ text: system }] : [];
    }
    if (Array.isArray(system)) {
      return system.filter((b) => b && b.type === "text" && typeof b.text === "string" && b.text.length > 0).map((b) => ({ text: b.text }));
    }
    return [];
  }
  function parseAnthropicMessage(msg) {
    if (!msg || msg.role !== "user" && msg.role !== "assistant") return null;
    const content = [];
    if (typeof msg.content === "string") {
      if (msg.content.length > 0) content.push({ type: "text", text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        const parsed = parseAnthropicContentBlock(block);
        if (parsed) content.push(parsed);
      }
    }
    return { role: msg.role, content };
  }
  function parseAnthropicContentBlock(block) {
    if (!block || typeof block !== "object") return null;
    switch (block.type) {
      case "text":
        if (typeof block.text === "string") {
          return { type: "text", text: block.text };
        }
        return null;
      case "image": {
        const src = block.source;
        return { type: "image", source: parseAnthropicImageSource(src) };
      }
      case "document": {
        const doc = block;
        const irSrc = parseAnthropicDocumentSource(doc.source);
        return {
          type: "document",
          source: irSrc,
          ...typeof doc.title === "string" && doc.title ? { title: doc.title } : {}
        };
      }
      case "tool_use": {
        const tu = block;
        return { type: "tool_use", id: tu.id, name: tu.name, input: tu.input ?? {} };
      }
      case "tool_result": {
        const tr = block;
        return {
          type: "tool_result",
          toolUseId: tr.tool_use_id,
          content: parseAnthropicToolResultContent(tr.content),
          ...tr.is_error ? { isError: true } : {}
        };
      }
      case "thinking": {
        const th = block;
        const text = typeof th.thinking === "string" ? th.thinking : th.text ?? "";
        return {
          type: "thinking",
          text,
          ...th.signature ? { signature: th.signature } : {}
        };
      }
      default:
        return null;
    }
  }
  function untranslatableSource(kind, src) {
    const type = isRecord2(src) && typeof src.type === "string" ? src.type : void 0;
    const what = type === void 0 ? "no valid source" : ["base64", "url", "text", "content"].includes(type) ? `a malformed ${type} source` : `source type ${type}`;
    return new TranslationError(
      "UNSUPPORTED_FEATURE",
      type === "file" ? `An ${kind} from Anthropic's Files API (source type file) can't be routed to another provider; send it inline.` : `An ${kind} with ${what} can't be routed to another provider.`
    );
  }
  function parseAnthropicImageSource(src) {
    if (isRecord2(src)) {
      if (src.type === "base64" && typeof src.media_type === "string" && typeof src.data === "string") {
        return { kind: "base64", mediaType: src.media_type, data: src.data };
      }
      if (src.type === "url" && typeof src.url === "string") {
        return { kind: "url", url: src.url };
      }
    }
    throw untranslatableSource("image", src);
  }
  function parseAnthropicDocumentSource(src) {
    if (isRecord2(src)) {
      if (src.type === "base64" && typeof src.media_type === "string" && typeof src.data === "string") {
        return { kind: "base64", mediaType: src.media_type, data: src.data };
      }
      if (src.type === "url" && typeof src.url === "string") {
        return { kind: "url", url: src.url, mediaType: "application/pdf" };
      }
      if (src.type === "text" && typeof src.data === "string") {
        return { kind: "text", text: src.data };
      }
      if (src.type === "content") {
        const content = src.content;
        if (typeof content === "string") return { kind: "text", text: content };
        if (Array.isArray(content) && content.every((b) => isRecord2(b) && b.type === "text" && typeof b.text === "string")) {
          return { kind: "text", text: content.map((b) => b.text).join("\n") };
        }
      }
    }
    throw untranslatableSource("document", src);
  }
  function parseAnthropicToolResultContent(content) {
    if (content == null) return { kind: "text", text: "" };
    if (typeof content === "string") return { kind: "text", text: content };
    if (!Array.isArray(content)) return { kind: "text", text: "" };
    const blocks = [];
    for (const b of content) {
      const parsed = parseAnthropicContentBlock(b);
      if (parsed) blocks.push(parsed);
    }
    return { kind: "blocks", blocks };
  }
  function serializeRequest3(ctx, ir) {
    if (typeof ir.n === "number" && ir.n > 1) {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        "Anthropic does not support generating multiple completions per request (n > 1)."
      );
    }
    const rules = claudeRequestRules(ctx.dstModel);
    let systemParts = ir.system.slice();
    let outputFormat;
    if (ir.responseFormat?.type === "json_schema" && constrainsOutput(ir.responseFormat.schema)) {
      if (!rules.structuredOutputs) {
        throw new TranslationError(
          "UNSUPPORTED_FEATURE",
          `This app asks for JSON that follows a schema, which ${ctx.dstModel} can't produce (no structured outputs). Pin the app to a model that supports them.`
        );
      }
      outputFormat = { type: "json_schema", schema: toClaudeOutputSchema(ir.responseFormat.schema) };
    } else if (ir.responseFormat) {
      systemParts.push({
        text: "Respond with valid JSON only. Do not include any prose outside the JSON object."
      });
    }
    let toolChoice = ir.toolChoice;
    if (!rules.forcedToolChoice && (toolChoice?.type === "any" || toolChoice?.type === "tool")) {
      if (ir.tools && ir.tools.length > 0) systemParts.push({ text: forcedToolInstruction(toolChoice) });
      toolChoice = { type: "auto" };
    }
    const forcedTool = toolChoice?.type === "any" || toolChoice?.type === "tool";
    const wantsThinking = ir.thinking?.enabled === true && !forcedTool;
    const requestedBudget = ir.thinking?.budgetTokens;
    const dst = getModel(ctx.dstModel);
    let maxTokens = typeof ir.maxTokens === "number" ? capMaxTokens(ir.maxTokens, ctx.dstModel, ctx.dstProviderId) : void 0;
    if (typeof maxTokens !== "number") {
      const room = ir.stream || ctx.srcDialect === "openai-responses" ? 32e3 : 4096;
      maxTokens = wantsThinking ? Math.min(
        dst?.maxOutput ?? 32e3,
        Math.max(MIN_THINKING_BUDGET, requestedBudget ?? DEFAULT_THINKING_BUDGET) + room
      ) : Math.min(dst?.maxOutput ?? 4096, room);
    }
    const thinking = wantsThinking ? anthropicThinking(rules.thinking, requestedBudget, maxTokens) : void 0;
    const out = {
      model: ctx.dstModel,
      max_tokens: maxTokens,
      messages: serializeMessagesToAnthropic(ir.messages)
    };
    if (systemParts.length > 0) {
      out.system = systemParts.map((p) => p.text).join("\n\n");
    }
    const { temperature, topP, topK } = claudeSampling(rules, !!thinking, ir);
    if (typeof temperature === "number") {
      out.temperature = Math.max(0, Math.min(1, temperature));
    }
    if (typeof topP === "number") out.top_p = topP;
    if (typeof topK === "number") out.top_k = topK;
    const stops = acceptedStopSequences2(ctx, ir.stopSequences ?? []);
    if (stops.length > 0) out.stop_sequences = stops;
    if (typeof ir.stream === "boolean") out.stream = ir.stream;
    if (ir.userId) out.metadata = { user_id: ir.userId };
    if (ir.tools && ir.tools.length > 0) {
      out.tools = ir.tools.map((t) => ({
        name: t.name,
        ...t.description ? { description: t.description } : {},
        input_schema: t.parameters ?? { type: "object", properties: {} }
      }));
    }
    if (toolChoice) {
      switch (toolChoice.type) {
        case "auto":
          out.tool_choice = { type: "auto" };
          break;
        case "any":
          out.tool_choice = { type: "any" };
          break;
        case "none":
          out.tool_choice = { type: "none" };
          break;
        case "tool":
          out.tool_choice = { type: "tool", name: toolChoice.name };
          break;
      }
    }
    if (ir.parallelToolCalls === false && out.tools && out.tool_choice?.type !== "none") {
      out.tool_choice = { ...out.tool_choice ?? { type: "auto" }, disable_parallel_tool_use: true };
    }
    if (out.tools && ir.toolChoice?.type !== "any" && ir.toolChoice?.type !== "tool" && ir.toolChoice?.type !== "none") {
      out.cache_control = { type: "ephemeral" };
    }
    if (thinking) out.thinking = thinking;
    if (outputFormat) out.output_config = { format: outputFormat };
    return JSON.stringify(out);
  }
  function constrainsOutput(schema) {
    if (!isRecord2(schema)) return false;
    return Object.entries(schema).some(([key, value]) => {
      if (SCHEMA_METADATA.has(key) || key === "title" || key === "description") return false;
      if (key === "type") return value !== "object";
      if (key === "additionalProperties") return value !== true && !(isRecord2(value) && Object.keys(value).length === 0);
      return true;
    });
  }
  var SCHEMA_METADATA = /* @__PURE__ */ new Set(["$schema", "$id", "$comment"]);
  var CLAUDE_STRING_FORMATS = /* @__PURE__ */ new Set([
    "date-time",
    "time",
    "date",
    "duration",
    "email",
    "hostname",
    "uri",
    "ipv4",
    "ipv6",
    "uuid"
  ]);
  function unsupportedSchema(why) {
    return new TranslationError(
      "UNSUPPORTED_FEATURE",
      `This app's JSON schema can't be sent to Claude as a structured output: ${why}.`
    );
  }
  function toClaudeOutputSchema(schema) {
    assertNoRecursiveRef(schema);
    return fitClaudeSchema(schema);
  }
  function fitClaudeSchema(node) {
    if (!isRecord2(node)) throw unsupportedSchema("a part of it is not a schema object");
    const rest = { ...node };
    const take = (key) => {
      const value = rest[key];
      delete rest[key];
      return value;
    };
    for (const key of SCHEMA_METADATA) delete rest[key];
    const out = {};
    for (const kind of ["$defs", "definitions"]) {
      const defs = take(kind);
      if (isRecord2(defs)) {
        out[kind] = Object.fromEntries(Object.entries(defs).map(([name, def]) => [name, fitClaudeSchema(def)]));
      }
    }
    const ref = take("$ref");
    if (typeof ref === "string") return { ...out, $ref: ref };
    const type = take("type");
    const anyOf = take("anyOf");
    const allOf = take("allOf");
    if (Array.isArray(anyOf)) out.anyOf = anyOf.map(fitClaudeSchema);
    else if (Array.isArray(rest.oneOf)) out.anyOf = take("oneOf").map(fitClaudeSchema);
    if (Array.isArray(allOf)) out.allOf = allOf.map(fitClaudeSchema);
    const isType = (t) => type === t || Array.isArray(type) && type.includes(t);
    const isObject = isType("object") || type === void 0 && isRecord2(rest.properties);
    if (type !== void 0) out.type = type;
    else if (isObject) out.type = "object";
    for (const key of ["title", "description", "enum", "const", "default"]) {
      if (key in rest) out[key] = take(key);
    }
    if (isObject) {
      const properties = take("properties");
      const additional = take("additionalProperties");
      if (!isRecord2(properties) && isRecord2(additional) && Object.keys(additional).length > 0) {
        throw unsupportedSchema("an object takes any property names, with values given by a schema");
      }
      out.properties = isRecord2(properties) ? Object.fromEntries(Object.entries(properties).map(([name, prop]) => [name, fitClaudeSchema(prop)])) : {};
      out.additionalProperties = false;
      const required = take("required");
      if (Array.isArray(required)) out.required = required;
    }
    if (isType("string") && typeof rest.format === "string" && CLAUDE_STRING_FORMATS.has(rest.format)) {
      out.format = take("format");
    }
    if (isType("array")) {
      if (isRecord2(rest.items)) out.items = fitClaudeSchema(take("items"));
      if (rest.minItems === 0 || rest.minItems === 1) out.minItems = take("minItems");
    }
    if (!("type" in out) && !out.anyOf && !out.allOf && !("enum" in out) && !("const" in out)) {
      throw unsupportedSchema("a part of it has no type");
    }
    const leftover = Object.entries(rest);
    if (leftover.length > 0) {
      const note = `{${leftover.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(", ")}}`;
      out.description = typeof out.description === "string" && out.description ? `${out.description}

${note}` : note;
    }
    return out;
  }
  function assertNoRecursiveRef(root) {
    const defs = /* @__PURE__ */ new Map();
    for (const kind of ["$defs", "definitions"]) {
      const group = root[kind];
      if (!isRecord2(group)) continue;
      for (const [name, def] of Object.entries(group)) {
        defs.set(`#/${kind}/${name.replace(/~/g, "~0").replace(/\//g, "~1")}`, def);
      }
    }
    const refsIn = (node, out = []) => {
      if (Array.isArray(node)) {
        for (const item of node) refsIn(item, out);
      } else if (isRecord2(node)) {
        for (const [key, value] of Object.entries(node)) {
          if (key === "$ref" && typeof value === "string") out.push(value);
          else if (node !== root || key !== "$defs" && key !== "definitions") refsIn(value, out);
        }
      }
      return out;
    };
    const acyclic = /* @__PURE__ */ new Set();
    const visit = (ref, path) => {
      if (acyclic.has(ref)) return;
      if (ref === "#" || path.includes(ref)) throw unsupportedSchema("it is recursive");
      if (!ref.startsWith("#")) throw unsupportedSchema(`it refers to another document (${ref})`);
      if (!defs.has(ref)) throw unsupportedSchema(`it refers to ${ref}, which is not one of its $defs`);
      for (const next of refsIn(defs.get(ref))) visit(next, [...path, ref]);
      acyclic.add(ref);
    };
    for (const ref of refsIn(root)) visit(ref, []);
    for (const ref of defs.keys()) visit(ref, []);
  }
  var MIN_THINKING_BUDGET = 1024;
  var DEFAULT_THINKING_BUDGET = 8192;
  var CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
  function parseClaudeId(model) {
    const id = model.toLowerCase();
    const named = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:[-.](\d{1,2})(?!\d))?/.exec(id);
    if (named) return { line: named[1], major: Number(named[2]), minor: Number(named[3] ?? 0), named: true };
    const legacy = /claude-(\d+)(?:[-.](\d)(?!\d))?-(opus|sonnet|haiku)/.exec(id);
    if (legacy) return { line: legacy[3], major: Number(legacy[1]), minor: Number(legacy[2] ?? 0), named: false };
    return null;
  }
  function claudeRequestRules(model) {
    const claude = parseClaudeId(model);
    if (!claude) {
      return {
        sampling: "single",
        thinking: "adaptive",
        forcedToolChoice: true,
        thinkingOff: null,
        thinkingOffUpToHigh: false,
        efforts: null,
        structuredOutputs: true
      };
    }
    const { line, major, minor, named } = claude;
    const atLeast = (maj, min) => major > maj || major === maj && minor >= min;
    const efforts = atLeast(4, 7) ? CLAUDE_EFFORTS : major === 4 && minor === 6 ? ["low", "medium", "high", "max"] : named && line === "opus" && major === 4 && minor === 5 ? ["low", "medium", "high"] : [];
    const structuredOutputs = named && (atLeast(4, 5) || line === "opus" && major === 4 && minor === 1);
    if (named && (line === "fable" || line === "mythos")) {
      return {
        sampling: "none",
        thinking: "adaptive",
        forcedToolChoice: !atLeast(5, 1),
        thinkingOff: atLeast(5, 0) ? "never" : "disabled",
        thinkingOffUpToHigh: false,
        efforts,
        structuredOutputs: true
      };
    }
    const forcedToolChoice = !(named && (line === "opus" || line === "sonnet") && atLeast(5, 5));
    let thinkingOff = "disabled";
    let thinkingOffUpToHigh = false;
    if (named && atLeast(5, 0)) {
      if (line === "opus") {
        thinkingOff = atLeast(5, 5) ? "never" : "disabled";
        thinkingOffUpToHigh = true;
      } else if (line === "sonnet" && atLeast(5, 5)) {
        thinkingOff = atLeast(5, 6) ? "never" : "between_tools";
        thinkingOffUpToHigh = true;
      } else if (line === "haiku" && atLeast(5, 5)) {
        thinkingOffUpToHigh = true;
      }
    }
    const off = { forcedToolChoice, thinkingOff, thinkingOffUpToHigh, efforts, structuredOutputs };
    if (atLeast(4, 7)) return { sampling: "none", thinking: "adaptive", ...off };
    if (major === 4 && minor === 6) return { sampling: "single", thinking: "either", ...off };
    return { sampling: "single", thinking: "budget", ...off };
  }
  function claudeSampling(rules, thinking, requested) {
    if (rules.sampling === "none") return {};
    let { temperature, topP, topK } = requested;
    if (thinking) {
      temperature = topK = void 0;
      if (typeof topP === "number" && (topP < 0.95 || topP > 1)) topP = void 0;
    }
    if (typeof temperature === "number") topP = void 0;
    return { temperature, topP, topK };
  }
  function shapeRequestForModel3(body, ctx) {
    const rules = claudeRequestRules(ctx.dstModel);
    if (typeof body.max_tokens === "number") {
      const capped = capMaxTokens(body.max_tokens, ctx.dstModel, ctx.dstProviderId);
      if (capped !== body.max_tokens) {
        body.max_tokens = capped;
        const thinking2 = body.thinking;
        if (isRecord2(thinking2) && typeof thinking2.budget_tokens === "number" && thinking2.budget_tokens >= capped) {
          if (capped - 1 >= MIN_THINKING_BUDGET) body.thinking = { ...thinking2, budget_tokens: capped - 1 };
          else delete body.thinking;
        }
      }
    }
    const isForced = (choice) => isRecord2(choice) && (choice.type === "any" || choice.type === "tool");
    if (!rules.forcedToolChoice && isForced(body.tool_choice)) {
      const choice = body.tool_choice;
      if (Array.isArray(body.tools) && body.tools.length > 0) {
        appendSystemText(
          body,
          forcedToolInstruction(choice.type === "tool" ? { type: "tool", name: String(choice.name) } : { type: "any" })
        );
      }
      const auto = { ...choice, type: "auto" };
      delete auto.name;
      body.tool_choice = auto;
    }
    const thinking = body.thinking;
    if (isRecord2(thinking) && (thinking.type === "enabled" || thinking.type === "adaptive")) {
      if (isForced(body.tool_choice)) {
        delete body.thinking;
      } else if (thinking.type === "enabled" && rules.thinking === "adaptive") {
        const adaptive = { ...thinking, type: "adaptive" };
        delete adaptive.budget_tokens;
        body.thinking = adaptive;
      } else if (thinking.type === "adaptive" && rules.thinking === "budget") {
        delete body.thinking;
      }
    } else if (isRecord2(thinking) && (thinking.type === "disabled" || thinking.type === "between_tools")) {
      if (rules.thinkingOff === "never") delete body.thinking;
      else if (rules.thinkingOff && thinking.type !== rules.thinkingOff) body.thinking = { type: rules.thinkingOff };
    }
    const outputConfig = body.output_config;
    if (isRecord2(outputConfig) && typeof outputConfig.effort === "string") {
      const effort = claudeEffort(outputConfig.effort, rules, body.thinking);
      if (effort === null) {
        const rest = { ...outputConfig };
        delete rest.effort;
        if (Object.keys(rest).length > 0) body.output_config = rest;
        else delete body.output_config;
      } else if (effort !== outputConfig.effort) {
        body.output_config = { ...outputConfig, effort };
      }
    }
    const thinkingOn = isRecord2(body.thinking) && (body.thinking.type === "enabled" || body.thinking.type === "adaptive");
    const requested = {
      temperature: typeof body.temperature === "number" ? body.temperature : void 0,
      topP: typeof body.top_p === "number" ? body.top_p : void 0,
      topK: typeof body.top_k === "number" ? body.top_k : void 0
    };
    const kept = claudeSampling(rules, thinkingOn, requested);
    if (requested.temperature !== void 0 && kept.temperature === void 0) delete body.temperature;
    if (requested.topP !== void 0 && kept.topP === void 0) delete body.top_p;
    if (requested.topK !== void 0 && kept.topK === void 0) delete body.top_k;
  }
  function claudeEffort(requested, rules, thinking) {
    let level = CLAUDE_EFFORTS.indexOf(requested);
    if (level < 0) return requested;
    const off = isRecord2(thinking) && (thinking.type === "disabled" || thinking.type === "between_tools");
    if (off && rules.thinkingOffUpToHigh) level = Math.min(level, CLAUDE_EFFORTS.indexOf("high"));
    if (rules.efforts === null) return CLAUDE_EFFORTS[level];
    if (rules.efforts.length === 0) return null;
    for (let i = level; i >= 0; i--) {
      if (rules.efforts.includes(CLAUDE_EFFORTS[i])) return CLAUDE_EFFORTS[i];
    }
    return rules.efforts[0];
  }
  function recognizesModel(model) {
    return parseClaudeId(model) !== null;
  }
  function isRecord2(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function appendSystemText(body, text) {
    const system = body.system;
    if (typeof system === "string" && system.length > 0) body.system = `${system}

${text}`;
    else if (Array.isArray(system) && system.length > 0) body.system = [...system, { type: "text", text }];
    else body.system = text;
  }
  function anthropicThinking(rule, requestedBudget, maxTokens) {
    const useBudget = rule === "budget" || rule === "either" && typeof requestedBudget === "number";
    if (!useBudget) return { type: "adaptive" };
    const budget = Math.min(
      Math.max(MIN_THINKING_BUDGET, requestedBudget ?? DEFAULT_THINKING_BUDGET),
      maxTokens - 1
    );
    if (budget < MIN_THINKING_BUDGET) return void 0;
    return { type: "enabled", budget_tokens: budget };
  }
  function serializeMessagesToAnthropic(messages) {
    const out = [];
    for (const msg of messages) {
      const wire = serializeMessageToAnthropic(msg);
      if (wire) out.push(wire);
    }
    return out;
  }
  function serializeMessageToAnthropic(msg) {
    const blocks = [];
    for (const b of msg.content) {
      if (b.type === "text" && b.text.trim().length === 0) continue;
      const wire = serializeContentBlockToAnthropic(b);
      if (wire) blocks.push(wire);
    }
    if (blocks.length === 0) return null;
    if (blocks.length === 1 && blocks[0].type === "text") {
      return { role: msg.role, content: blocks[0].text };
    }
    return { role: msg.role, content: blocks };
  }
  function serializeContentBlockToAnthropic(block) {
    switch (block.type) {
      case "text":
        return { type: "text", text: block.text };
      case "image":
        return { type: "image", source: irImageSourceToAnthropic(block.source) };
      case "document":
        return {
          type: "document",
          source: irDocumentSourceToAnthropic(block.source),
          ...block.title ? { title: block.title } : {}
        };
      case "tool_use":
        return { type: "tool_use", id: block.id, name: block.name, input: block.input };
      case "tool_result": {
        let content;
        if (block.content.kind === "text") {
          content = block.content.text;
        } else {
          const nested = [];
          for (const inner of block.content.blocks) {
            const wire = serializeContentBlockToAnthropic(inner);
            if (wire) nested.push(wire);
          }
          content = nested;
        }
        return {
          type: "tool_result",
          tool_use_id: block.toolUseId,
          content,
          ...block.isError ? { is_error: true } : {}
        };
      }
      case "thinking":
        if (!block.signature || isForeignReasoning(block.signature)) return null;
        return { type: "thinking", thinking: block.text, signature: block.signature };
    }
  }
  function irDocumentSourceToAnthropic(source) {
    if (source.kind === "text") return { type: "text", media_type: "text/plain", data: source.text };
    const mediaType = source.kind === "base64" ? source.mediaType : source.mediaType ?? "application/pdf";
    if (mediaType !== "application/pdf") {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        `Anthropic accepts PDF and plain-text documents only, not ${mediaType}.`
      );
    }
    if (source.kind === "base64") return { type: "base64", media_type: mediaType, data: source.data };
    return { type: "url", url: source.url };
  }
  function irImageSourceToAnthropic(source) {
    if (source.kind === "base64") {
      return { type: "base64", media_type: source.mediaType, data: source.data };
    }
    return { type: "url", url: source.url };
  }
  function acceptedStopSequences2(_ctx, stops) {
    return stops.filter((s) => s.trim().length > 0);
  }
  function parseResponse3(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError(
        "INVALID_JSON",
        `Anthropic response body is not valid JSON: ${err.message}`
      );
    }
    if (parsed.type === "error") {
      return {
        error: {
          type: parsed.error?.type ?? "api_error",
          message: parsed.error?.message ?? "Anthropic API error"
        }
      };
    }
    const content = [];
    if (Array.isArray(parsed.content)) {
      for (const block of parsed.content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && typeof block.text === "string") {
          content.push({ type: "text", text: block.text });
        } else if (block.type === "tool_use") {
          const tu = block;
          content.push({
            type: "tool_use",
            id: tu.id,
            name: tu.name,
            input: tu.input ?? {}
          });
        } else if (block.type === "thinking") {
          const th = block;
          const text = typeof th.thinking === "string" ? th.thinking : th.text ?? "";
          content.push({
            type: "thinking",
            text,
            ...th.signature ? { signature: th.signature } : {}
          });
        }
      }
    }
    return {
      id: parsed.id,
      model: parsed.model,
      content,
      stopReason: mapAnthropicStopToIR(parsed.stop_reason),
      stopSequence: parsed.stop_sequence ?? null,
      usage: {
        ...promptUsage(parsed.usage),
        outputTokens: parsed.usage?.output_tokens ?? 0
      }
    };
  }
  function serializeResponse3(ctx, ir) {
    if (isIRError(ir)) {
      return JSON.stringify({
        type: "error",
        error: { type: anthropicErrorType(ir.error), message: ir.error.message }
      });
    }
    const content = [];
    for (const block of ir.content) {
      if (block.type === "text") {
        content.push({ type: "text", text: block.text });
      } else if (block.type === "tool_use") {
        content.push({ type: "tool_use", id: block.id, name: block.name, input: block.input });
      } else if (block.type === "thinking") {
        content.push({
          type: "thinking",
          thinking: block.text,
          ...block.signature ? { signature: block.signature } : {}
        });
      }
    }
    if (content.length === 0) content.push({ type: "text", text: "" });
    const out = {
      id: ir.id ?? `msg_${ctx.requestId}`,
      type: "message",
      role: "assistant",
      model: ctx.srcModel ?? ir.model ?? ctx.dstModel,
      content,
      stop_reason: mapIRStopToAnthropic(ir.stopReason),
      stop_sequence: ir.stopSequence ?? null,
      usage: {
        ...anthropicPromptUsage(ir.usage),
        output_tokens: ir.usage.outputTokens
      }
    };
    return JSON.stringify(out);
  }
  function mapAnthropicStopToIR(stop) {
    switch (stop) {
      case "end_turn":
        return "end_turn";
      case "max_tokens":
        return "max_tokens";
      case "stop_sequence":
        return "stop_sequence";
      case "tool_use":
        return "tool_use";
      case "refusal":
        return "refusal";
      case "pause_turn":
        return "other";
      default:
        return "end_turn";
    }
  }
  function mapIRStopToAnthropic(stop) {
    switch (stop) {
      case "end_turn":
        return "end_turn";
      case "max_tokens":
        return "max_tokens";
      case "stop_sequence":
        return "stop_sequence";
      case "tool_use":
        return "tool_use";
      case "refusal":
        return "refusal";
      case "error":
      case "other":
        return "end_turn";
    }
  }
  function createStreamParser3() {
    let buffer = "";
    let done = false;
    let cached = false;
    return {
      process(chunk) {
        buffer += chunk.replace(/\r/g, "");
        const events = [];
        let idx;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (done) continue;
          parseAnthropicFrame(frame, events, cached);
          const last = events[events.length - 1];
          if (last?.type === "message_start") cached = frame.includes("cache_read_input_tokens");
          if (events.length > 0 && events[events.length - 1].type === "message_stop") {
            done = true;
          }
        }
        return events;
      },
      flush() {
        return [];
      }
    };
  }
  function parseAnthropicFrame(frame, out, cached) {
    const data = parseDataLine(frame);
    if (!data) return;
    switch (data.type) {
      case "message_start": {
        const id = data.message?.id ?? "";
        out.push({
          type: "message_start",
          id,
          model: data.message?.model,
          usage: {
            ...promptUsage(data.message?.usage),
            outputTokens: data.message?.usage?.output_tokens ?? 0
          }
        });
        return;
      }
      case "content_block_start": {
        const index = data.index;
        const cb = data.content_block;
        if (typeof index !== "number" || !cb) return;
        if (cb.type === "text") {
          out.push({ type: "content_block_start", index, block: { type: "text" } });
        } else if (cb.type === "tool_use") {
          out.push({
            type: "content_block_start",
            index,
            block: { type: "tool_use", id: cb.id ?? "", name: cb.name ?? "" }
          });
        } else if (cb.type === "thinking") {
          out.push({ type: "content_block_start", index, block: { type: "thinking" } });
        }
        return;
      }
      case "content_block_delta": {
        const index = data.index;
        if (typeof index !== "number") return;
        const deltaType = data.delta?.type;
        if (deltaType === "text_delta" && typeof data.delta?.text === "string") {
          out.push({ type: "text_delta", index, text: data.delta.text });
        } else if (deltaType === "input_json_delta" && typeof data.delta?.partial_json === "string") {
          out.push({ type: "tool_input_delta", index, partialJson: data.delta.partial_json });
        } else if (deltaType === "thinking_delta" && typeof data.delta?.thinking === "string") {
          out.push({ type: "thinking_delta", index, text: data.delta.thinking });
        } else if (deltaType === "signature_delta" && typeof data.delta?.signature === "string") {
          out.push({ type: "thinking_signature", index, signature: data.delta.signature });
        }
        return;
      }
      case "content_block_stop": {
        const index = data.index;
        if (typeof index !== "number") return;
        out.push({ type: "content_block_stop", index });
        return;
      }
      case "message_delta": {
        const stopReason = data.delta?.stop_reason ? mapAnthropicStopToIR(data.delta.stop_reason) : void 0;
        const usage = {};
        if (typeof data.usage?.input_tokens === "number" && (data.usage.cache_read_input_tokens != null || !cached)) {
          Object.assign(usage, promptUsage(data.usage));
        }
        if (typeof data.usage?.output_tokens === "number") usage.outputTokens = data.usage.output_tokens;
        out.push({
          type: "message_delta",
          ...stopReason ? { stopReason } : {},
          ...Object.keys(usage).length > 0 ? { usage } : {}
        });
        return;
      }
      case "message_stop":
        out.push({ type: "message_stop" });
        return;
      case "ping":
        return;
      case "error":
        out.push({
          type: "error",
          error: {
            type: data.error?.type ?? "api_error",
            message: data.error?.message ?? "Anthropic stream error"
          }
        });
        return;
      default:
        return;
    }
  }
  function parseDataLine(frame) {
    const lines = frame.split("\n");
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        const json = line.slice(6);
        try {
          return JSON.parse(json);
        } catch {
          return void 0;
        }
      }
    }
    return void 0;
  }
  function createStreamSerializer3(ctx) {
    const state = {
      messageId: `msg_${ctx.requestId}`,
      model: ctx.srcModel ?? ctx.dstModel,
      // The app's own model is echoed back, as serializeResponse does; the
      // upstream model only fills in when the app's is unknown.
      modelPinned: ctx.srcModel != null,
      inputTokens: 0,
      cacheReadTokens: void 0,
      outputTokens: 0,
      started: false,
      done: false,
      openBlocks: /* @__PURE__ */ new Set()
    };
    return {
      process(events) {
        let out = "";
        for (const event of events) {
          out += handleEvent(event, state);
        }
        return out;
      },
      flush() {
        if (state.done) return "";
        let out = "";
        for (const idx of state.openBlocks) {
          out += emitFrame("content_block_stop", { type: "content_block_stop", index: idx });
        }
        state.openBlocks.clear();
        if (state.started) {
          out += emitFrame("message_delta", {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { ...anthropicPromptUsage(state), output_tokens: state.outputTokens }
          });
          out += emitFrame("message_stop", { type: "message_stop" });
        }
        state.done = true;
        return out;
      }
    };
  }
  function handleEvent(event, state) {
    if (state.done) return "";
    switch (event.type) {
      case "message_start": {
        state.started = true;
        if (event.id) state.messageId = event.id;
        if (event.model && !state.modelPinned) state.model = event.model;
        if (typeof event.usage.inputTokens === "number") state.inputTokens = event.usage.inputTokens;
        if (typeof event.usage.cacheReadTokens === "number") state.cacheReadTokens = event.usage.cacheReadTokens;
        if (typeof event.usage.outputTokens === "number") state.outputTokens = event.usage.outputTokens;
        return emitFrame("message_start", {
          type: "message_start",
          message: {
            id: state.messageId,
            type: "message",
            role: "assistant",
            content: [],
            model: state.model,
            stop_reason: null,
            stop_sequence: null,
            usage: { ...anthropicPromptUsage(state), output_tokens: 0 }
          }
        });
      }
      case "content_block_start": {
        state.openBlocks.add(event.index);
        if (event.block.type === "text") {
          return emitFrame("content_block_start", {
            type: "content_block_start",
            index: event.index,
            content_block: { type: "text", text: "" }
          });
        }
        if (event.block.type === "tool_use") {
          return emitFrame("content_block_start", {
            type: "content_block_start",
            index: event.index,
            content_block: {
              type: "tool_use",
              id: event.block.id,
              name: event.block.name,
              input: {}
            }
          });
        }
        return emitFrame("content_block_start", {
          type: "content_block_start",
          index: event.index,
          content_block: { type: "thinking", thinking: "" }
        });
      }
      case "text_delta":
        return emitFrame("content_block_delta", {
          type: "content_block_delta",
          index: event.index,
          delta: { type: "text_delta", text: event.text }
        });
      case "tool_input_delta":
        return emitFrame("content_block_delta", {
          type: "content_block_delta",
          index: event.index,
          delta: { type: "input_json_delta", partial_json: event.partialJson }
        });
      case "thinking_delta":
        return emitFrame("content_block_delta", {
          type: "content_block_delta",
          index: event.index,
          delta: { type: "thinking_delta", thinking: event.text }
        });
      case "thinking_signature":
        return emitFrame("content_block_delta", {
          type: "content_block_delta",
          index: event.index,
          delta: { type: "signature_delta", signature: event.signature }
        });
      case "content_block_stop":
        state.openBlocks.delete(event.index);
        return emitFrame("content_block_stop", {
          type: "content_block_stop",
          index: event.index
        });
      case "message_delta": {
        if (typeof event.usage?.inputTokens === "number") state.inputTokens = event.usage.inputTokens;
        if (typeof event.usage?.cacheReadTokens === "number") state.cacheReadTokens = event.usage.cacheReadTokens;
        if (typeof event.usage?.outputTokens === "number") state.outputTokens = event.usage.outputTokens;
        const stopReason = mapIRStopToAnthropic(event.stopReason ?? "end_turn");
        return emitFrame("message_delta", {
          type: "message_delta",
          delta: { stop_reason: stopReason, stop_sequence: event.stopSequence ?? null },
          usage: { ...anthropicPromptUsage(state), output_tokens: state.outputTokens }
        });
      }
      case "message_stop":
        state.done = true;
        return emitFrame("message_stop", { type: "message_stop" });
      case "error":
        state.done = true;
        return emitFrame("error", {
          type: "error",
          error: { type: anthropicErrorType(event.error), message: event.error.message }
        });
    }
  }
  function emitFrame(eventType, data) {
    return `event: ${eventType}
data: ${JSON.stringify(data)}

`;
  }

  // src/translate/adapters/gemini.ts
  var geminiAdapter = {
    family: "gemini",
    chatEndpoint: "/v1beta/models",
    matchesChatEndpoint(url) {
      try {
        const u = new URL(url);
        return /^\/v1beta\/models\/[^/]+:(?:stream)?[Gg]enerateContent$/.test(u.pathname);
      } catch {
        return false;
      }
    },
    buildChatUrl(base, model, stream) {
      const b = base.replace(/\/$/, "");
      const method = stream ? "streamGenerateContent" : "generateContent";
      const suffix = stream ? "?alt=sse" : "";
      return `${b}/v1beta/models/${encodeURIComponent(model)}:${method}${suffix}`;
    },
    rewriteUrlModel,
    parseRequest: parseRequest4,
    acceptedStopSequences: acceptedStopSequences3,
    serializeRequest: serializeRequest4,
    parseResponse: parseResponse4,
    serializeResponse: serializeResponse4,
    createStreamParser: createStreamParser4,
    createStreamSerializer: createStreamSerializer4
  };
  function rewriteUrlModel(url, model) {
    const end = url.search(/[?#]/);
    const path = end < 0 ? url : url.slice(0, end);
    const rest = end < 0 ? "" : url.slice(end);
    const match = /^(https?:\/\/[^/?#]+(?:\/[^?#]*)?\/models\/)[^/?#:]+(:(?:streamGenerateContent|generateContent|countTokens))$/.exec(path);
    if (!match) return null;
    return `${match[1]}${encodeURIComponent(model)}${match[2]}${rest}`;
  }
  function parseRequest4(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError(
        "INVALID_JSON",
        `Gemini request body is not valid JSON: ${err.message}`
      );
    }
    normalizeSnakeCase(parsed);
    const ir = {
      system: parseSystemInstruction(parsed.systemInstruction),
      messages: []
    };
    if (Array.isArray(parsed.contents)) {
      const pairing = { calls: [] };
      parsed.contents.forEach((c, i) => {
        const msg = parseGeminiContent(c, i, pairing);
        if (msg) ir.messages.push(msg);
      });
    }
    const gc = parsed.generationConfig;
    if (gc) {
      if (typeof gc.temperature === "number") ir.temperature = gc.temperature;
      if (typeof gc.topP === "number") ir.topP = gc.topP;
      if (typeof gc.topK === "number") ir.topK = gc.topK;
      if (typeof gc.maxOutputTokens === "number") ir.maxTokens = gc.maxOutputTokens;
      if (Array.isArray(gc.stopSequences) && gc.stopSequences.length > 0) {
        ir.stopSequences = gc.stopSequences.slice();
      }
      if (gc.responseMimeType === "application/json") {
        const schema = gc.responseJsonSchema ?? fromGeminiOpenApiSchema(gc.responseSchema);
        if (schema) {
          ir.responseFormat = { type: "json_schema", schema };
        } else {
          ir.responseFormat = { type: "json" };
        }
      }
      const budget = gc.thinkingConfig?.thinkingBudget;
      if (typeof budget === "number") {
        if (budget > 0) ir.thinking = { enabled: true, budgetTokens: budget };
        else if (budget === -1) ir.thinking = { enabled: true };
      }
    }
    if (Array.isArray(parsed.tools) && parsed.tools.length > 0) {
      const flat = [];
      for (const group of parsed.tools) {
        if (!group?.functionDeclarations) continue;
        for (const fn of group.functionDeclarations) {
          flat.push({
            name: fn.name,
            ...fn.description ? { description: fn.description } : {},
            parameters: fn.parametersJsonSchema ?? fromGeminiOpenApiSchema(fn.parameters) ?? { type: "object", properties: {} }
          });
        }
      }
      if (flat.length > 0) ir.tools = flat;
    }
    const tcMode = parsed.toolConfig?.functionCallingConfig?.mode;
    if (tcMode) {
      switch (tcMode) {
        case "AUTO":
          ir.toolChoice = { type: "auto" };
          break;
        case "ANY":
        case "VALIDATED": {
          const allowed = parsed.toolConfig?.functionCallingConfig?.allowedFunctionNames;
          if (Array.isArray(allowed) && allowed.length === 1) {
            ir.toolChoice = { type: "tool", name: allowed[0] };
          } else {
            ir.toolChoice = { type: "any" };
          }
          break;
        }
        case "NONE":
          ir.toolChoice = { type: "none" };
          break;
      }
    }
    return ir;
  }
  function isJsonObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }
  var OPENAPI_INT64_KEYS = /* @__PURE__ */ new Set(["minItems", "maxItems", "minLength", "maxLength", "minProperties", "maxProperties"]);
  function fromGeminiOpenApiSchema(schema) {
    return openApiToJsonSchema(schema, true);
  }
  function openApiToJsonSchema(schema, root) {
    if (!isJsonObject(schema)) return schema;
    const convert = (v) => openApiToJsonSchema(v, false);
    const out = {};
    for (const [key, value] of Object.entries(schema)) {
      switch (key) {
        case "type":
          if (typeof value !== "string") out.type = value;
          else if (value.toUpperCase() !== "TYPE_UNSPECIFIED") out.type = value.toLowerCase();
          break;
        case "properties":
          out.properties = isJsonObject(value) ? Object.fromEntries(Object.entries(value).map(([name, prop]) => [name, convert(prop)])) : value;
          break;
        case "items":
          out.items = Array.isArray(value) ? value.map(convert) : convert(value);
          break;
        case "anyOf":
        case "allOf":
        case "oneOf":
        case "prefixItems":
          out[key] = Array.isArray(value) ? value.map(convert) : value;
          break;
        case "nullable":
        case "propertyOrdering":
        case "example":
          break;
        case "format":
          if (value !== "enum") out.format = value;
          break;
        default:
          out[key] = OPENAPI_INT64_KEYS.has(key) && typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
      }
    }
    if (schema.nullable !== true || root || out.type === "null") return out;
    const isNull = (s) => isJsonObject(s) && s.type === "null";
    if (Array.isArray(out.anyOf)) {
      if (!out.anyOf.some(isNull)) out.anyOf = [...out.anyOf, { type: "null" }];
      return out;
    }
    const { description, title, default: dflt, ...rest } = out;
    return {
      ...description !== void 0 ? { description } : {},
      ...title !== void 0 ? { title } : {},
      ...dflt !== void 0 ? { default: dflt } : {},
      anyOf: [rest, { type: "null" }]
    };
  }
  function camelizeKeys(obj, keys) {
    if (!isJsonObject(obj)) return;
    for (const [snake, camel] of Object.entries(keys)) {
      if (snake in obj && !(camel in obj)) obj[camel] = obj[snake];
    }
  }
  function normalizeSnakeCase(req) {
    const r = req;
    if (!isJsonObject(r)) return;
    camelizeKeys(r, {
      system_instruction: "systemInstruction",
      generation_config: "generationConfig",
      tool_config: "toolConfig",
      safety_settings: "safetySettings"
    });
    camelizeKeys(r.generationConfig, {
      max_output_tokens: "maxOutputTokens",
      top_p: "topP",
      top_k: "topK",
      stop_sequences: "stopSequences",
      candidate_count: "candidateCount",
      response_mime_type: "responseMimeType",
      response_schema: "responseSchema",
      response_json_schema: "responseJsonSchema",
      thinking_config: "thinkingConfig"
    });
    if (isJsonObject(r.generationConfig)) {
      camelizeKeys(r.generationConfig.thinkingConfig, {
        thinking_budget: "thinkingBudget",
        include_thoughts: "includeThoughts"
      });
    }
    camelizeKeys(r.toolConfig, { function_calling_config: "functionCallingConfig" });
    if (isJsonObject(r.toolConfig)) {
      camelizeKeys(r.toolConfig.functionCallingConfig, { allowed_function_names: "allowedFunctionNames" });
    }
    if (Array.isArray(r.tools)) {
      for (const group of r.tools) {
        camelizeKeys(group, { function_declarations: "functionDeclarations" });
        if (isJsonObject(group) && Array.isArray(group.functionDeclarations)) {
          for (const fn of group.functionDeclarations) {
            camelizeKeys(fn, { parameters_json_schema: "parametersJsonSchema" });
          }
        }
      }
    }
    const withParts = [...Array.isArray(r.contents) ? r.contents : [], r.systemInstruction];
    for (const content of withParts) {
      if (!isJsonObject(content) || !Array.isArray(content.parts)) continue;
      for (const part of content.parts) {
        camelizeKeys(part, {
          inline_data: "inlineData",
          file_data: "fileData",
          function_call: "functionCall",
          function_response: "functionResponse"
        });
        if (!isJsonObject(part)) continue;
        camelizeKeys(part.inlineData, { mime_type: "mimeType" });
        camelizeKeys(part.fileData, { mime_type: "mimeType", file_uri: "fileUri" });
      }
    }
  }
  function parseSystemInstruction(si) {
    if (!si || !Array.isArray(si.parts)) return [];
    const out = [];
    for (const p of si.parts) {
      if (p && "text" in p && typeof p.text === "string" && p.text.length > 0) {
        out.push({ text: p.text });
      }
    }
    return out;
  }
  function pairToolResultId(fr, pairing) {
    const pending = pairing.calls.filter((c) => !c.used);
    const match = (fr.id ? pending.find((c) => c.id === fr.id) : void 0) ?? pending.find((c) => c.name === fr.name) ?? pending[0];
    if (!match) return fr.id ?? fr.name;
    match.used = true;
    return match.id;
  }
  function parseGeminiContent(c, contentIndex, pairing) {
    if (!c || !Array.isArray(c.parts)) return null;
    const role = c.role === "model" ? "assistant" : "user";
    const blocks = [];
    if (role === "assistant") pairing.calls = [];
    for (const [partIndex, part] of c.parts.entries()) {
      if (!part || typeof part !== "object") continue;
      if ("text" in part && typeof part.text === "string") {
        blocks.push({ type: "text", text: part.text });
      } else if ("inlineData" in part && part.inlineData) {
        const { mimeType, data } = part.inlineData;
        blocks.push(
          isNonImageType(mimeType) ? { type: "document", source: { kind: "base64", mediaType: mimeType, data } } : { type: "image", source: { kind: "base64", mediaType: mimeType, data } }
        );
      } else if ("fileData" in part && part.fileData) {
        const { mimeType, fileUri } = part.fileData;
        blocks.push(
          isNonImageType(mimeType) ? { type: "document", source: { kind: "url", url: fileUri, ...mimeType ? { mediaType: mimeType } : {} } } : { type: "image", source: { kind: "url", url: fileUri } }
        );
      } else if ("functionCall" in part && part.functionCall) {
        const fc = part.functionCall;
        const id = fc.id ?? `fc_${contentIndex}_${partIndex}`;
        if (role === "assistant") pairing.calls.push({ id, name: fc.name, used: false });
        blocks.push({
          type: "tool_use",
          id,
          name: fc.name,
          input: fc.args ?? {}
        });
      } else if ("functionResponse" in part && part.functionResponse) {
        const fr = part.functionResponse;
        blocks.push({
          type: "tool_result",
          toolUseId: pairToolResultId(fr, pairing),
          content: { kind: "text", text: JSON.stringify(fr.response ?? {}) }
        });
      }
    }
    return { role, content: blocks };
  }
  function acceptedStopSequences3(_ctx, stops) {
    return stops.slice(0, 5);
  }
  function serializeRequest4(ctx, ir) {
    if (ir.tools && ir.tools.length > 0 && ir.responseFormat) {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        "Combining tools with JSON response format is not supported when translating to Gemini."
      );
    }
    if (typeof ir.n === "number" && ir.n > 1) {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        "Gemini does not reliably support generating multiple completions per request."
      );
    }
    const toolUseNames = /* @__PURE__ */ new Map();
    for (const msg of ir.messages) {
      for (const b of msg.content) {
        if (b.type === "tool_use") toolUseNames.set(b.id, b.name);
      }
    }
    const contents = [];
    for (const msg of ir.messages) {
      const c = serializeMessageToGemini(msg, toolUseNames, signsFunctionCalls(ctx.dstModel));
      if (c) contents.push(c);
    }
    const out = {
      contents
    };
    if (ir.system.length > 0) {
      out.systemInstruction = {
        parts: ir.system.map((p) => ({ text: p.text }))
      };
    }
    const gc = {};
    if (typeof ir.temperature === "number") gc.temperature = ir.temperature;
    if (typeof ir.topP === "number") gc.topP = ir.topP;
    if (typeof ir.topK === "number") gc.topK = ir.topK;
    if (typeof ir.maxTokens === "number") gc.maxOutputTokens = capMaxTokens(ir.maxTokens, ctx.dstModel, ctx.dstProviderId);
    const stops = acceptedStopSequences3(ctx, ir.stopSequences ?? []);
    if (stops.length > 0) gc.stopSequences = stops;
    if (ir.responseFormat?.type === "json") {
      gc.responseMimeType = "application/json";
    } else if (ir.responseFormat?.type === "json_schema") {
      gc.responseMimeType = "application/json";
      gc.responseJsonSchema = toGeminiJsonSchema(ir.responseFormat.schema);
    }
    if (ir.thinking?.enabled) {
      const budget = ir.thinking.budgetTokens;
      gc.thinkingConfig = {
        ...typeof budget === "number" ? { thinkingBudget: typeof gc.maxOutputTokens === "number" ? Math.min(budget, gc.maxOutputTokens) : budget } : {}
      };
    }
    if (Object.keys(gc).length > 0) out.generationConfig = gc;
    if (ir.tools && ir.tools.length > 0) {
      out.tools = [
        {
          // parametersJsonSchema, not parameters: see responseJsonSchema above.
          functionDeclarations: ir.tools.map((t) => ({
            name: t.name,
            ...t.description ? { description: t.description } : {},
            ...isEmptyObjectSchema(t.parameters) ? {} : { parametersJsonSchema: toGeminiJsonSchema(t.parameters) }
          }))
        }
      ];
    }
    if (ir.toolChoice) {
      switch (ir.toolChoice.type) {
        case "auto":
          out.toolConfig = { functionCallingConfig: { mode: "AUTO" } };
          break;
        case "any":
          out.toolConfig = { functionCallingConfig: { mode: "ANY" } };
          break;
        case "none":
          out.toolConfig = { functionCallingConfig: { mode: "NONE" } };
          break;
        case "tool":
          out.toolConfig = {
            functionCallingConfig: {
              mode: "ANY",
              allowedFunctionNames: [ir.toolChoice.name]
            }
          };
          break;
      }
    }
    void ctx;
    return JSON.stringify(out);
  }
  function toGeminiJsonSchema(schema) {
    if (schema === null || typeof schema !== "object" || Array.isArray(schema)) return schema;
    const rest = { ...schema };
    delete rest.$schema;
    return rest;
  }
  function isEmptyObjectSchema(schema) {
    if (schema == null) return true;
    if (typeof schema !== "object" || Array.isArray(schema)) return false;
    for (const [key, value] of Object.entries(schema)) {
      if (key === "$schema" || key === "additionalProperties" || key === "description") continue;
      if (key === "type" && value === "object") continue;
      if (key === "properties" && isEmptyRecord(value)) continue;
      if (key === "required" && Array.isArray(value) && value.length === 0) continue;
      return false;
    }
    return true;
  }
  function isEmptyRecord(value) {
    return value !== null && typeof value === "object" && Object.keys(value).length === 0;
  }
  var THOUGHT_SIGNATURE_SKIP = "skip_thought_signature_validator";
  function signsFunctionCalls(model) {
    return !/(?:^|\/)gemini-[12](?:[.-]|$)/i.test(model);
  }
  function serializeMessageToGemini(msg, toolUseNames, signFunctionCalls) {
    const parts = [];
    let signed = false;
    for (const block of msg.content) {
      const wire = serializeBlockToGemini(block, toolUseNames);
      if (!wire) continue;
      if (signFunctionCalls && msg.role === "assistant" && !signed && "functionCall" in wire) {
        wire.thoughtSignature = THOUGHT_SIGNATURE_SKIP;
        signed = true;
      }
      parts.push(wire);
      if (block.type === "tool_result" && block.content.kind === "blocks") {
        for (const inner of block.content.blocks) {
          if (inner.type === "image") parts.push(irImageToGeminiPart(inner.source));
          else if (inner.type === "document" && inner.source.kind !== "text") {
            parts.push(irDocumentToGeminiPart(inner.source));
          }
        }
      }
    }
    if (parts.length === 0) return null;
    return {
      role: msg.role === "assistant" ? "model" : "user",
      parts
    };
  }
  function serializeBlockToGemini(block, toolUseNames) {
    switch (block.type) {
      case "text":
        return { text: block.text };
      case "image":
        return irImageToGeminiPart(block.source);
      case "document":
        return irDocumentToGeminiPart(block.source);
      case "tool_use":
        return {
          functionCall: {
            id: block.id,
            name: block.name,
            args: block.input ?? {}
          }
        };
      case "tool_result": {
        const name = toolUseNames.get(block.toolUseId) ?? block.toolUseId;
        return {
          functionResponse: {
            id: block.toolUseId,
            name,
            response: parseToolResultForGemini(block.content)
          }
        };
      }
      case "thinking":
        return null;
    }
  }
  function irImageToGeminiPart(source) {
    if (source.kind === "base64") {
      return { inlineData: { mimeType: source.mediaType, data: source.data } };
    }
    return { fileData: { fileUri: source.url } };
  }
  function irDocumentToGeminiPart(source) {
    if (source.kind === "base64") {
      return { inlineData: { mimeType: source.mediaType, data: source.data } };
    }
    if (source.kind === "url") {
      return { fileData: { ...source.mediaType ? { mimeType: source.mediaType } : {}, fileUri: source.url } };
    }
    return { text: source.text };
  }
  function isNonImageType(mimeType) {
    return typeof mimeType === "string" && mimeType.length > 0 && !mimeType.startsWith("image/");
  }
  function parseToolResultForGemini(content) {
    if (content.kind === "text") return toStruct(content.text);
    const text = content.blocks.map((b) => b.type === "text" ? b.text : b.type === "document" && b.source.kind === "text" ? b.source.text : "").filter((s) => s.length > 0).join("\n");
    return toStruct(text);
  }
  function toStruct(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { result: text };
    }
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    return { result: parsed };
  }
  function parseResponse4(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError(
        "INVALID_JSON",
        `Gemini response body is not valid JSON: ${err.message}`
      );
    }
    if (parsed.error) {
      return {
        error: {
          type: parsed.error.status ?? "api_error",
          message: parsed.error.message ?? "Gemini API error",
          ...typeof parsed.error.code === "number" ? { code: String(parsed.error.code), status: parsed.error.code } : {}
        }
      };
    }
    const candidate = parsed.candidates?.[0];
    const blocks = [];
    let hasToolUse = false;
    let toolCallIndex = 0;
    const blocked = !candidate ? promptBlockedText(parsed.promptFeedback) : null;
    if (blocked) blocks.push({ type: "text", text: blocked });
    if (candidate?.content?.parts) {
      for (const part of candidate.content.parts) {
        if (!part || typeof part !== "object") continue;
        if ("text" in part && typeof part.text === "string" && part.text.length > 0) {
          blocks.push({ type: "text", text: part.text });
        } else if ("functionCall" in part && part.functionCall) {
          hasToolUse = true;
          blocks.push({
            type: "tool_use",
            id: part.functionCall.id ?? upstreamCallId(parsed.responseId, toolCallIndex++),
            name: part.functionCall.name,
            input: part.functionCall.args ?? {}
          });
        }
      }
    }
    const inputTokens = parsed.usageMetadata?.promptTokenCount ?? 0;
    const candidateTokens = parsed.usageMetadata?.candidatesTokenCount ?? 0;
    const thoughtsTokens = parsed.usageMetadata?.thoughtsTokenCount ?? 0;
    return {
      id: parsed.responseId,
      model: parsed.modelVersion,
      content: blocks,
      stopReason: blocked ? "refusal" : mapGeminiFinishToIR(candidate?.finishReason, hasToolUse),
      stopSequence: null,
      usage: {
        inputTokens,
        outputTokens: candidateTokens + thoughtsTokens
      }
    };
  }
  function promptBlockedText(feedback) {
    if (!feedback?.blockReason) return null;
    return feedback.blockReasonMessage || `Prompt blocked: ${feedback.blockReason}`;
  }
  var upstreamCallCounter = 0;
  function upstreamCallId(responseId, index) {
    const suffix = `_${index}`;
    const base = (responseId ?? "").replace(/[^A-Za-z0-9_-]/g, "");
    if (base) return `call_${base.slice(0, 40 - 5 - suffix.length)}${suffix}`;
    return `call_${Date.now().toString(36)}_${(upstreamCallCounter++).toString(36)}${suffix}`;
  }
  function serializeResponse4(ctx, ir) {
    if (isIRError(ir)) {
      const { code, status } = geminiError(ir.error);
      return JSON.stringify({ error: { code, message: ir.error.message, status } });
    }
    const parts = [];
    for (const block of ir.content) {
      if (block.type === "text") {
        parts.push({ text: block.text });
      } else if (block.type === "tool_use") {
        parts.push({
          functionCall: {
            id: block.id,
            name: block.name,
            args: block.input ?? {}
          }
        });
      }
    }
    if (parts.length === 0) parts.push({ text: "" });
    const out = {
      candidates: [
        {
          content: { role: "model", parts },
          finishReason: mapIRStopToGeminiFinish(ir.stopReason),
          index: 0
        }
      ],
      usageMetadata: {
        promptTokenCount: ir.usage.inputTokens,
        candidatesTokenCount: ir.usage.outputTokens,
        totalTokenCount: ir.usage.inputTokens + ir.usage.outputTokens
      },
      modelVersion: ctx.srcModel ?? ir.model ?? ctx.dstModel,
      ...ir.id ? { responseId: ir.id } : {}
    };
    return JSON.stringify(out);
  }
  function mapGeminiFinishToIR(finish, hasToolUse) {
    if (finish === "STOP" && hasToolUse) return "tool_use";
    switch (finish) {
      case "STOP":
        return "end_turn";
      case "MAX_TOKENS":
        return "max_tokens";
      case "SAFETY":
      case "RECITATION":
      case "BLOCKLIST":
      case "PROHIBITED_CONTENT":
      case "SPII":
        return "refusal";
      case "MALFORMED_FUNCTION_CALL":
        return "error";
      case "LANGUAGE":
      case "OTHER":
        return "other";
      default:
        return "end_turn";
    }
  }
  function mapIRStopToGeminiFinish(stop) {
    switch (stop) {
      case "end_turn":
      case "stop_sequence":
      case "tool_use":
        return "STOP";
      case "max_tokens":
        return "MAX_TOKENS";
      case "refusal":
        return "SAFETY";
      case "error":
        return "OTHER";
      case "other":
        return "OTHER";
    }
  }
  function createStreamParser4() {
    const state = {
      buffer: "",
      started: false,
      nextBlockIndex: 0,
      textBlockIndex: null,
      textBlockOpen: false,
      inputTokens: 0,
      outputTokens: 0,
      done: false,
      pendingFinish: null,
      messageId: "",
      model: void 0,
      hasToolUse: false,
      toolCallCount: 0
    };
    return {
      process(chunk) {
        state.buffer += chunk.replace(/\r/g, "");
        const events = [];
        let idx;
        while ((idx = state.buffer.indexOf("\n\n")) !== -1) {
          const frame = state.buffer.slice(0, idx);
          state.buffer = state.buffer.slice(idx + 2);
          if (state.done) continue;
          processGeminiFrame(frame, state, events);
        }
        return events;
      },
      flush() {
        if (state.done) return [];
        const events = [];
        const rest = state.buffer;
        state.buffer = "";
        if (rest.trim().length > 0) {
          processGeminiFrame(rest, state, events);
          if (state.done) return events;
        }
        if (state.textBlockOpen && state.textBlockIndex != null) {
          events.push({ type: "content_block_stop", index: state.textBlockIndex });
          state.textBlockOpen = false;
        }
        if (state.started) {
          events.push({
            type: "message_delta",
            stopReason: state.pendingFinish ?? "end_turn",
            usage: { inputTokens: state.inputTokens, outputTokens: state.outputTokens }
          });
          events.push({ type: "message_stop" });
        }
        state.done = true;
        return events;
      }
    };
  }
  function processGeminiFrame(frame, state, events) {
    const dataLine = extractGeminiDataLine(frame);
    if (dataLine == null) {
      const error = bareStreamError(frame);
      if (error) pushGeminiStreamError(error, state, events);
      return;
    }
    let data;
    try {
      data = JSON.parse(dataLine);
    } catch {
      return;
    }
    if (data.error) {
      pushGeminiStreamError(data.error, state, events);
      return;
    }
    if (!state.started) {
      state.started = true;
      if (data.responseId) state.messageId = data.responseId;
      if (data.modelVersion) state.model = data.modelVersion;
      events.push({
        type: "message_start",
        id: state.messageId,
        model: state.model,
        usage: {}
      });
    }
    if (data.usageMetadata) {
      if (typeof data.usageMetadata.promptTokenCount === "number") {
        state.inputTokens = data.usageMetadata.promptTokenCount;
      }
      const cand = data.usageMetadata.candidatesTokenCount ?? 0;
      const thoughts = data.usageMetadata.thoughtsTokenCount ?? 0;
      if (cand > 0 || thoughts > 0) state.outputTokens = cand + thoughts;
    }
    const candidate = data.candidates?.[0];
    if (!candidate) {
      const blocked = promptBlockedText(data.promptFeedback);
      if (blocked) {
        if (!state.textBlockOpen) {
          state.textBlockIndex = state.nextBlockIndex++;
          state.textBlockOpen = true;
          events.push({ type: "content_block_start", index: state.textBlockIndex, block: { type: "text" } });
        }
        events.push({ type: "text_delta", index: state.textBlockIndex, text: blocked });
        state.pendingFinish = "refusal";
      }
      return;
    }
    if (Array.isArray(candidate.content?.parts)) {
      for (const part of candidate.content.parts) {
        if (!part || typeof part !== "object") continue;
        if ("text" in part && typeof part.text === "string" && part.text.length > 0) {
          if (!state.textBlockOpen) {
            state.textBlockIndex = state.nextBlockIndex++;
            state.textBlockOpen = true;
            events.push({
              type: "content_block_start",
              index: state.textBlockIndex,
              block: { type: "text" }
            });
          }
          events.push({ type: "text_delta", index: state.textBlockIndex, text: part.text });
        } else if ("functionCall" in part && part.functionCall) {
          if (state.textBlockOpen && state.textBlockIndex != null) {
            events.push({ type: "content_block_stop", index: state.textBlockIndex });
            state.textBlockOpen = false;
            state.textBlockIndex = null;
          }
          const blockIdx = state.nextBlockIndex++;
          const fc = part.functionCall;
          state.hasToolUse = true;
          events.push({
            type: "content_block_start",
            index: blockIdx,
            block: {
              type: "tool_use",
              id: fc.id ?? upstreamCallId(state.messageId || data.responseId, state.toolCallCount++),
              name: fc.name
            }
          });
          events.push({
            type: "tool_input_delta",
            index: blockIdx,
            partialJson: JSON.stringify(fc.args ?? {})
          });
          events.push({ type: "content_block_stop", index: blockIdx });
        }
      }
    }
    if (candidate.finishReason) {
      state.pendingFinish = mapGeminiFinishToIR(candidate.finishReason, state.hasToolUse);
    }
  }
  function pushGeminiStreamError(error, state, events) {
    state.done = true;
    events.push({
      type: "error",
      error: {
        type: error.status ?? "api_error",
        message: error.message ?? "Gemini stream error",
        ...typeof error.code === "number" ? { status: error.code } : {}
      }
    });
  }
  function bareStreamError(frame) {
    let parsed;
    try {
      parsed = JSON.parse(frame.trim());
    } catch {
      return null;
    }
    if (Array.isArray(parsed) && parsed.length === 1) parsed = parsed[0];
    if (!isJsonObject(parsed) || !isJsonObject(parsed.error)) return null;
    return parsed.error;
  }
  function extractGeminiDataLine(frame) {
    const lines = frame.split("\n");
    for (const line of lines) {
      if (line.startsWith("data: ")) return line.slice(6);
      if (line.startsWith("data:")) return line.slice(5).trimStart();
    }
    return null;
  }
  function createStreamSerializer4(ctx) {
    const state = {
      model: ctx.srcModel ?? ctx.dstModel,
      responseId: `msg_${ctx.requestId}`,
      blocks: /* @__PURE__ */ new Map(),
      inputTokens: 0,
      outputTokens: 0,
      pendingFinish: "STOP",
      done: false
    };
    function emitFrame2(data) {
      return `data: ${JSON.stringify(data)}

`;
    }
    return {
      process(events) {
        let out = "";
        for (const event of events) {
          if (state.done) break;
          switch (event.type) {
            case "message_start":
              if (event.id) state.responseId = event.id;
              if (event.model && ctx.srcModel == null) state.model = event.model;
              if (typeof event.usage.inputTokens === "number") state.inputTokens = event.usage.inputTokens;
              if (typeof event.usage.outputTokens === "number") state.outputTokens = event.usage.outputTokens;
              break;
            case "content_block_start":
              state.blocks.set(event.index, {
                type: event.block.type,
                ...event.block.type === "tool_use" ? { id: event.block.id, name: event.block.name } : {},
                args: ""
              });
              break;
            case "text_delta":
              out += emitFrame2({
                candidates: [
                  {
                    content: { role: "model", parts: [{ text: event.text }] },
                    index: 0
                  }
                ],
                modelVersion: state.model,
                responseId: state.responseId
              });
              break;
            case "tool_input_delta": {
              const entry = state.blocks.get(event.index);
              if (entry) entry.args += event.partialJson;
              break;
            }
            case "content_block_stop": {
              const entry = state.blocks.get(event.index);
              if (entry && entry.type === "tool_use" && entry.name) {
                let args = {};
                if (entry.args) {
                  try {
                    args = JSON.parse(entry.args);
                  } catch {
                    args = { _raw: entry.args };
                  }
                }
                out += emitFrame2({
                  candidates: [
                    {
                      content: {
                        role: "model",
                        parts: [{ functionCall: { id: entry.id, name: entry.name, args } }]
                      },
                      index: 0
                    }
                  ],
                  modelVersion: state.model,
                  responseId: state.responseId
                });
              }
              state.blocks.delete(event.index);
              break;
            }
            case "thinking_delta":
            case "thinking_signature":
              break;
            case "message_delta":
              if (typeof event.usage?.inputTokens === "number") state.inputTokens = event.usage.inputTokens;
              if (typeof event.usage?.outputTokens === "number") state.outputTokens = event.usage.outputTokens;
              state.pendingFinish = mapIRStopToGeminiFinish(event.stopReason ?? "end_turn");
              break;
            case "message_stop":
              out += emitFrame2({
                candidates: [
                  {
                    content: { role: "model", parts: [] },
                    finishReason: state.pendingFinish,
                    index: 0
                  }
                ],
                usageMetadata: {
                  promptTokenCount: state.inputTokens,
                  candidatesTokenCount: state.outputTokens,
                  totalTokenCount: state.inputTokens + state.outputTokens
                },
                modelVersion: state.model,
                responseId: state.responseId
              });
              state.done = true;
              break;
            case "error": {
              const { code, status } = geminiError(event.error);
              out += JSON.stringify({ error: { code, message: event.error.message, status } });
              state.done = true;
              break;
            }
          }
        }
        return out;
      },
      flush() {
        state.done = true;
        return "";
      }
    };
  }

  // src/translate/adapters/cohere.ts
  var CHAT_ENDPOINT4 = "/v2/chat";
  var cohereAdapter = {
    family: "cohere",
    chatEndpoint: CHAT_ENDPOINT4,
    matchesChatEndpoint(url) {
      try {
        const u = new URL(url);
        return u.pathname === CHAT_ENDPOINT4 || u.pathname.endsWith(CHAT_ENDPOINT4);
      } catch {
        return false;
      }
    },
    buildChatUrl(base) {
      return `${base.replace(/\/$/, "")}${CHAT_ENDPOINT4}`;
    },
    parseRequest: parseRequest5,
    serializeRequest: serializeRequest5,
    acceptedStopSequences: acceptedStopSequences4,
    shapeRequestForModel: shapeRequestForModel4,
    parseResponse: parseResponse5,
    serializeResponse: serializeResponse5,
    createStreamParser: createStreamParser5,
    createStreamSerializer: createStreamSerializer5
  };
  function parseRequest5(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError(
        "INVALID_JSON",
        `Cohere request body is not valid JSON: ${err.message}`
      );
    }
    const ir = {
      model: parsed.model,
      system: [],
      messages: []
    };
    if (Array.isArray(parsed.messages)) {
      ir.messages = translateCohereConversationToIR(parsed.messages, ir);
    }
    if (typeof parsed.temperature === "number") ir.temperature = parsed.temperature;
    if (typeof parsed.p === "number") ir.topP = parsed.p;
    if (typeof parsed.k === "number") ir.topK = parsed.k;
    if (typeof parsed.max_tokens === "number") ir.maxTokens = parsed.max_tokens;
    if (Array.isArray(parsed.stop_sequences) && parsed.stop_sequences.length > 0) {
      ir.stopSequences = parsed.stop_sequences.slice();
    }
    if (typeof parsed.stream === "boolean") ir.stream = parsed.stream;
    if (parsed.response_format) {
      if (parsed.response_format.type === "json_object") {
        if (parsed.response_format.json_schema) {
          ir.responseFormat = { type: "json_schema", schema: parsed.response_format.json_schema };
        } else {
          ir.responseFormat = { type: "json" };
        }
      }
    }
    if (Array.isArray(parsed.tools) && parsed.tools.length > 0) {
      ir.tools = parsed.tools.filter((t) => t && t.type === "function" && t.function).map((t) => ({
        name: t.function.name,
        ...t.function.description ? { description: t.function.description } : {},
        parameters: t.function.parameters ?? { type: "object", properties: {} }
      }));
    }
    if (parsed.tool_choice === "REQUIRED") {
      ir.toolChoice = { type: "any" };
    } else if (parsed.tool_choice === "NONE") {
      ir.toolChoice = { type: "none" };
    }
    if (parsed.thinking && parsed.thinking.type === "enabled") {
      ir.thinking = {
        enabled: true,
        ...typeof parsed.thinking.token_budget === "number" ? { budgetTokens: parsed.thinking.token_budget } : {}
      };
    }
    return ir;
  }
  function translateCohereConversationToIR(messages, ir) {
    const out = [];
    let pendingToolResults = [];
    const flushPending = () => {
      if (pendingToolResults.length === 0) return;
      out.push({ role: "user", content: pendingToolResults });
      pendingToolResults = [];
    };
    for (const m of messages) {
      if (!m || typeof m !== "object") continue;
      switch (m.role) {
        case "system": {
          const text = flattenCohereContent(m.content);
          if (text) ir.system.push({ text });
          break;
        }
        case "tool": {
          pendingToolResults.push({
            type: "tool_result",
            toolUseId: m.tool_call_id,
            content: { kind: "text", text: flattenCohereToolResultContent(m.content) }
          });
          break;
        }
        case "user": {
          const blocks = parseCohereUserContent(m.content);
          if (pendingToolResults.length > 0) {
            out.push({ role: "user", content: [...pendingToolResults, ...blocks] });
            pendingToolResults = [];
          } else {
            out.push({ role: "user", content: blocks });
          }
          break;
        }
        case "assistant": {
          flushPending();
          out.push(parseCohereAssistantMessage(m));
          break;
        }
      }
    }
    flushPending();
    return out;
  }
  function parseCohereUserContent(content) {
    if (typeof content === "string") {
      return content.length > 0 ? [{ type: "text", text: content }] : [];
    }
    if (!Array.isArray(content)) return [];
    const out = [];
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      if (part.type === "text" && typeof part.text === "string") {
        out.push({ type: "text", text: part.text });
      } else if (part.type === "image_url") {
        const url = extractCohereImageUrl(part.image_url);
        const source = parseImageUrl2(url);
        if (source) out.push({ type: "image", source });
      }
    }
    return out;
  }
  function parseCohereAssistantMessage(m) {
    const blocks = [];
    if (m.tool_plan && m.tool_plan.length > 0) {
      blocks.push({ type: "thinking", text: m.tool_plan, toolPlanning: true });
    }
    const content = m.content;
    if (typeof content === "string") {
      if (content) blocks.push({ type: "text", text: content });
    } else if (Array.isArray(m.content)) {
      for (const part of m.content) {
        if (!part || typeof part !== "object") continue;
        if (part.type === "text" && typeof part.text === "string") {
          blocks.push({ type: "text", text: part.text });
        } else if (part.type === "thinking" && typeof part.thinking === "string") {
          blocks.push({ type: "thinking", text: part.thinking });
        }
      }
    }
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (!tc || tc.type !== "function" || !tc.function) continue;
        let input;
        try {
          input = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          input = { _raw: tc.function.arguments };
        }
        blocks.push({ type: "tool_use", id: tc.id, name: tc.function.name, input });
      }
    }
    return { role: "assistant", content: blocks };
  }
  function flattenCohereContent(content) {
    if (content == null) return "";
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.map((p) => p && typeof p === "object" && p.type === "text" ? p.text ?? "" : "").filter((s) => s.length > 0).join("\n");
  }
  function flattenCohereToolResultContent(content) {
    if (content == null) return "";
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.map((p) => {
      if (!p || typeof p !== "object") return "";
      if (p.type === "document" && p.document && typeof p.document.data === "string") {
        return p.document.data;
      }
      if (p.type === "text" && typeof p.text === "string") {
        return p.text;
      }
      return "";
    }).filter((s) => s.length > 0).join("\n");
  }
  function extractCohereImageUrl(image_url) {
    if (typeof image_url === "string") return image_url;
    if (image_url && typeof image_url === "object" && typeof image_url.url === "string") {
      return image_url.url;
    }
    return "";
  }
  function parseImageUrl2(url) {
    if (!url) return null;
    if (url.startsWith("data:")) {
      const match = /^data:([^;,]+);base64,(.+)$/.exec(url);
      if (!match) return null;
      return { kind: "base64", mediaType: match[1], data: match[2] };
    }
    if (url.startsWith("http://") || url.startsWith("https://")) {
      return { kind: "url", url };
    }
    return null;
  }
  function serializeRequest5(ctx, ir) {
    if (typeof ir.n === "number" && ir.n > 1) {
      throw new TranslationError(
        "UNSUPPORTED_FEATURE",
        "Cohere v2 does not support generating multiple completions per request."
      );
    }
    const messages = [];
    const reasons = cohereReasons(ctx.dstModel);
    const systemParts = ir.system.map((p) => p.text);
    let tools = ir.tools;
    let toolChoice = ir.toolChoice;
    if (reasons && toolChoice) {
      if (toolChoice.type === "none") tools = void 0;
      else if (toolChoice.type !== "auto" && tools && tools.length > 0) systemParts.push(forcedToolInstruction(toolChoice));
      toolChoice = void 0;
    }
    const systemText = systemParts.join("\n\n");
    if (systemText) messages.push({ role: "system", content: systemText });
    const acceptsImages = cohereAcceptsImages(ctx.dstModel);
    for (const msg of ir.messages) {
      for (const wire of serializeMessageToCohere(msg, ctx.dstModel, acceptsImages)) {
        messages.push(wire);
      }
    }
    const out = {
      model: ctx.dstModel,
      messages
    };
    if (typeof ir.maxTokens === "number") out.max_tokens = capMaxTokens(ir.maxTokens, ctx.dstModel, ctx.dstProviderId);
    if (typeof ir.temperature === "number") out.temperature = ir.temperature;
    if (typeof ir.topP === "number") out.p = Math.min(0.99, Math.max(0.01, ir.topP));
    if (typeof ir.topK === "number") out.k = Math.min(500, Math.max(0, Math.round(ir.topK)));
    const stops = acceptedStopSequences4(ctx, ir.stopSequences ?? []);
    if (stops.length > 0) out.stop_sequences = stops;
    if (typeof ir.stream === "boolean") out.stream = ir.stream;
    if (ir.responseFormat?.type === "json") {
      out.response_format = { type: "json_object" };
    } else if (ir.responseFormat?.type === "json_schema") {
      out.response_format = { type: "json_object", json_schema: ir.responseFormat.schema };
    }
    if (tools && tools.length > 0) {
      out.tools = tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          ...t.description ? { description: t.description } : {},
          parameters: t.parameters ?? { type: "object", properties: {} }
        }
      }));
    }
    if (toolChoice) {
      switch (toolChoice.type) {
        case "any":
          out.tool_choice = "REQUIRED";
          break;
        case "tool":
          if (tools?.length === 1 && tools[0].name === toolChoice.name) {
            out.tool_choice = "REQUIRED";
            break;
          }
          throw new TranslationError(
            "UNSUPPORTED_FEATURE",
            "Cohere does not support forcing a specific tool by name."
          );
        case "none":
          out.tool_choice = "NONE";
          break;
      }
    }
    let budget = reasons && ir.thinking?.enabled ? ir.thinking.budgetTokens : void 0;
    if (typeof budget === "number" && typeof out.max_tokens === "number" && budget >= out.max_tokens) {
      budget = out.max_tokens - 1;
    }
    if (typeof budget === "number" && budget > 0) {
      out.thinking = { type: "enabled", token_budget: budget };
    }
    return JSON.stringify(out);
  }
  function serializeMessageToCohere(msg, model, acceptsImages) {
    if (msg.role === "user") return serializeUserMessageToCohere(msg, model, acceptsImages);
    return serializeAssistantMessageToCohere(msg, cohereReasons(model));
  }
  function acceptedStopSequences4(_ctx, stops) {
    return stops.slice(0, 5);
  }
  function cohereAcceptsImages(model) {
    return getModel(model)?.capabilities.vision ?? /vision|^command-a-plus/i.test(model);
  }
  function serializeUserMessageToCohere(msg, model, acceptsImages) {
    const out = [];
    const userParts = [];
    const toolAttachments = [];
    for (const block of msg.content) {
      switch (block.type) {
        case "text":
          if (block.text) userParts.push({ type: "text", text: block.text });
          break;
        case "image": {
          const url = irImageSourceToUrl(block.source);
          if (url) userParts.push({ type: "image_url", image_url: { url } });
          break;
        }
        case "document":
          userParts.push({ type: "text", text: documentText(block.source) });
          break;
        case "tool_result": {
          const images = [];
          const omitted = [];
          if (block.content.kind === "blocks") {
            for (const inner of block.content.blocks) {
              if (inner.type === "image") {
                if (acceptsImages) {
                  images.push({ type: "image_url", image_url: { url: irImageSourceToUrl(inner.source) } });
                } else {
                  omitted.push(`[image omitted: ${model} does not accept images]`);
                }
              } else if (inner.type === "document" && inner.source.kind !== "text") {
                omitted.push("[document omitted: Cohere does not accept PDF or other binary documents]");
              }
            }
          }
          let text = [flattenIRToolResultContent2(block.content), ...omitted].filter((t) => t.length > 0).join("\n");
          if (images.length > 0) {
            if (!text) text = TOOL_ATTACHMENTS_NOTE2;
            toolAttachments.push({ type: "text", text: `Attachments from tool call ${block.toolUseId}:` }, ...images);
          }
          out.push({ role: "tool", tool_call_id: block.toolUseId, content: text });
          break;
        }
        default:
          break;
      }
    }
    userParts.unshift(...toolAttachments);
    if (userParts.length > 0) {
      if (userParts.every((p) => p.type === "text")) {
        out.push({
          role: "user",
          content: userParts.map((p) => p.text).join("\n")
        });
      } else {
        out.push({ role: "user", content: userParts });
      }
    }
    return out;
  }
  function serializeAssistantMessageToCohere(msg, reasons) {
    const content = [];
    const toolCalls = [];
    let toolPlan = "";
    for (const block of msg.content) {
      if (block.type === "text") {
        if (block.text) content.push({ type: "text", text: block.text });
      } else if (block.type === "thinking") {
        if (!block.text) continue;
        if (!block.toolPlanning) {
          if (reasons) content.push({ type: "thinking", thinking: block.text });
        } else if (reasons) {
          content.push({ type: "text", text: block.text });
        } else {
          toolPlan += block.text;
        }
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          type: "function",
          function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) }
        });
      }
    }
    const said = content.some((part) => part.type === "text");
    const out = [];
    if (content.length > 0 && (said || toolCalls.length === 0)) out.push({ role: "assistant", content });
    if (toolCalls.length > 0) {
      out.push({
        role: "assistant",
        ...!said && content.length > 0 ? { content } : {},
        ...toolPlan ? { tool_plan: toolPlan } : {},
        tool_calls: toolCalls
      });
    }
    return out;
  }
  function cohereReasons(model) {
    return getModel(model)?.capabilities.reasoning ?? /^command-a-(?:reasoning|plus)(?![a-z])/i.test(model);
  }
  function isRecord3(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function shapeRequestForModel4(body, ctx) {
    const reasons = cohereReasons(ctx.dstModel);
    if (typeof body.max_tokens === "number") body.max_tokens = capMaxTokens(body.max_tokens, ctx.dstModel, ctx.dstProviderId);
    if (Array.isArray(body.messages)) {
      body.messages = body.messages.flatMap((m) => {
        if (!isRecord3(m) || m.role !== "assistant") return [m];
        const out = { ...m };
        const hasCalls = Array.isArray(out.tool_calls) && out.tool_calls.length > 0;
        if (reasons && typeof out.tool_plan === "string") {
          const plan = out.tool_plan;
          delete out.tool_plan;
          return plan ? [{ role: "assistant", content: [{ type: "text", text: plan }] }, out] : [out];
        } else if (!reasons && Array.isArray(out.content)) {
          const content = out.content.filter((part) => !(isRecord3(part) && part.type === "thinking"));
          if (content.length === 0 && out.content.length > 0 && !hasCalls) return [];
          out.content = content;
        }
        return [out];
      });
    }
    if (!reasons) {
      delete body.thinking;
      return;
    }
    if (body.tool_choice === "NONE") delete body.tools;
    else if (body.tool_choice === "REQUIRED" && Array.isArray(body.tools) && body.tools.length > 0 && Array.isArray(body.messages)) {
      body.messages = [{ role: "system", content: forcedToolInstruction({ type: "any" }) }, ...body.messages];
    }
    delete body.tool_choice;
    if (isRecord3(body.thinking)) {
      const { type, token_budget: budget } = body.thinking;
      if (type === "disabled" && /^command-a-plus/i.test(ctx.dstModel)) delete body.thinking;
      else if (typeof budget === "number" && typeof body.max_tokens === "number" && budget >= body.max_tokens) {
        body.thinking = { ...body.thinking, token_budget: Math.max(1, body.max_tokens - 1) };
      }
    }
  }
  function irImageSourceToUrl(source) {
    if (source.kind === "base64") {
      return `data:${source.mediaType};base64,${source.data}`;
    }
    return source.url;
  }
  var TOOL_ATTACHMENTS_NOTE2 = "[The tool returned images; they follow in the next user message.]";
  function documentText(source) {
    if (source.kind === "text") return source.text;
    throw binaryDocumentError();
  }
  function binaryDocumentError() {
    return new TranslationError(
      "UNSUPPORTED_FEATURE",
      "Cohere does not accept PDF or other binary documents; only plain-text documents can be translated."
    );
  }
  function flattenIRToolResultContent2(content) {
    if (content.kind === "text") return content.text;
    return content.blocks.map((b) => b.type === "text" ? b.text : b.type === "document" && b.source.kind === "text" ? b.source.text : "").filter((s) => s.length > 0).join("\n");
  }
  function parseResponse5(body) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      throw new TranslationError(
        "INVALID_JSON",
        `Cohere response body is not valid JSON: ${err.message}`
      );
    }
    if (typeof parsed.message === "string") {
      return {
        error: {
          type: "api_error",
          message: parsed.message
        }
      };
    }
    const msg = parsed.message;
    if (!msg || msg.role !== "assistant") {
      return {
        error: {
          type: "api_error",
          message: "Cohere returned an unexpected response shape"
        }
      };
    }
    const blocks = [];
    if (typeof msg.tool_plan === "string" && msg.tool_plan.length > 0) {
      blocks.push({ type: "thinking", text: msg.tool_plan, toolPlanning: true });
    }
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (!part || typeof part !== "object") continue;
        if (part.type === "text" && typeof part.text === "string") {
          blocks.push({ type: "text", text: part.text });
        } else if (part.type === "thinking" && typeof part.thinking === "string") {
          blocks.push({ type: "thinking", text: part.thinking });
        }
      }
    }
    if (Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        if (!tc || tc.type !== "function" || !tc.function) continue;
        let input;
        try {
          input = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          input = { _raw: tc.function.arguments };
        }
        blocks.push({ type: "tool_use", id: tc.id, name: tc.function.name, input });
      }
    }
    const tokens = parsed.usage?.tokens;
    return {
      id: parsed.id,
      content: blocks,
      stopReason: mapCohereFinishToIR(parsed.finish_reason),
      stopSequence: null,
      usage: {
        inputTokens: tokens?.input_tokens ?? 0,
        outputTokens: tokens?.output_tokens ?? 0
      }
    };
  }
  function serializeResponse5(ctx, ir) {
    if (isIRError(ir)) {
      return JSON.stringify({ message: ir.error.message });
    }
    const contentParts = [];
    const toolCalls = [];
    let toolPlan;
    for (const block of ir.content) {
      if (block.type === "text") {
        contentParts.push({ type: "text", text: block.text });
      } else if (block.type === "thinking") {
        if (block.toolPlanning) {
          toolPlan = (toolPlan ?? "") + block.text;
        } else if (block.text) {
          contentParts.push({ type: "thinking", thinking: block.text });
        }
      } else if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          type: "function",
          function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) }
        });
      }
    }
    const out = {
      id: ir.id ?? `msg_${ctx.requestId}`,
      finish_reason: mapIRStopToCohere(ir.stopReason),
      message: {
        role: "assistant",
        content: contentParts,
        ...toolPlan ? { tool_plan: toolPlan } : {},
        ...toolCalls.length > 0 ? { tool_calls: toolCalls } : {}
      },
      usage: {
        tokens: {
          input_tokens: ir.usage.inputTokens,
          output_tokens: ir.usage.outputTokens
        },
        billed_units: {
          input_tokens: ir.usage.inputTokens,
          output_tokens: ir.usage.outputTokens
        }
      }
    };
    return JSON.stringify(out);
  }
  function mapCohereFinishToIR(finish) {
    switch (finish) {
      case "COMPLETE":
        return "end_turn";
      case "STOP_SEQUENCE":
        return "stop_sequence";
      case "MAX_TOKENS":
        return "max_tokens";
      case "TOOL_CALL":
        return "tool_use";
      case "ERROR":
        return "error";
      case "TIMEOUT":
        return "other";
      default:
        return "end_turn";
    }
  }
  function mapIRStopToCohere(stop) {
    switch (stop) {
      case "end_turn":
        return "COMPLETE";
      case "max_tokens":
        return "MAX_TOKENS";
      case "stop_sequence":
        return "STOP_SEQUENCE";
      case "tool_use":
        return "TOOL_CALL";
      case "error":
        return "ERROR";
      case "refusal":
        return "ERROR";
      case "other":
        return "COMPLETE";
    }
  }
  function createStreamParser5() {
    const state = {
      buffer: "",
      started: false,
      done: false,
      messageId: "",
      // cohere index → IR block index
      textBlocks: /* @__PURE__ */ new Map(),
      toolBlocks: /* @__PURE__ */ new Map(),
      toolPlanOpen: false,
      toolPlanIndex: null,
      nextBlockIndex: 0
    };
    return {
      process(chunk) {
        state.buffer += chunk.replace(/\r/g, "");
        const events = [];
        let idx;
        while ((idx = state.buffer.indexOf("\n\n")) !== -1) {
          const frame = state.buffer.slice(0, idx);
          state.buffer = state.buffer.slice(idx + 2);
          if (state.done) continue;
          processCohereFrame(frame, state, events);
        }
        return events;
      },
      flush() {
        if (state.done) return [];
        state.done = true;
        return [];
      }
    };
  }
  function processCohereFrame(frame, state, events) {
    const dataLine = extractCohereDataLine(frame);
    if (dataLine == null) return;
    let data;
    try {
      data = JSON.parse(dataLine);
    } catch {
      return;
    }
    switch (data.type) {
      case "message-start": {
        if (state.started) return;
        state.started = true;
        state.messageId = data.id ?? "";
        events.push({
          type: "message_start",
          id: state.messageId,
          usage: {}
        });
        return;
      }
      case "content-start": {
        if (typeof data.index !== "number") return;
        const blockIdx = state.nextBlockIndex++;
        state.textBlocks.set(data.index, blockIdx);
        events.push({
          type: "content_block_start",
          index: blockIdx,
          block: { type: data.delta?.message?.content?.type === "thinking" ? "thinking" : "text" }
        });
        return;
      }
      case "content-delta": {
        if (typeof data.index !== "number") return;
        const blockIdx = state.textBlocks.get(data.index);
        if (blockIdx == null) return;
        const { text, thinking } = data.delta?.message?.content ?? {};
        if (typeof text === "string" && text.length > 0) {
          events.push({ type: "text_delta", index: blockIdx, text });
        } else if (typeof thinking === "string" && thinking.length > 0) {
          events.push({ type: "thinking_delta", index: blockIdx, text: thinking });
        }
        return;
      }
      case "content-end": {
        if (typeof data.index !== "number") return;
        const blockIdx = state.textBlocks.get(data.index);
        if (blockIdx == null) return;
        events.push({ type: "content_block_stop", index: blockIdx });
        state.textBlocks.delete(data.index);
        return;
      }
      case "tool-plan-delta": {
        const text = data.delta?.message?.tool_plan;
        if (typeof text !== "string" || text.length === 0) return;
        if (!state.toolPlanOpen) {
          state.toolPlanIndex = state.nextBlockIndex++;
          state.toolPlanOpen = true;
          events.push({
            type: "content_block_start",
            index: state.toolPlanIndex,
            block: { type: "thinking", toolPlanning: true }
          });
        }
        events.push({ type: "thinking_delta", index: state.toolPlanIndex, text });
        return;
      }
      case "tool-call-start": {
        if (state.toolPlanOpen && state.toolPlanIndex != null) {
          events.push({ type: "content_block_stop", index: state.toolPlanIndex });
          state.toolPlanOpen = false;
          state.toolPlanIndex = null;
        }
        if (typeof data.index !== "number") return;
        const tc = data.delta?.message?.tool_calls;
        if (!tc || !tc.id || !tc.function?.name) return;
        const blockIdx = state.nextBlockIndex++;
        state.toolBlocks.set(data.index, {
          blockIndex: blockIdx,
          id: tc.id,
          name: tc.function.name
        });
        events.push({
          type: "content_block_start",
          index: blockIdx,
          block: { type: "tool_use", id: tc.id, name: tc.function.name }
        });
        return;
      }
      case "tool-call-delta": {
        if (typeof data.index !== "number") return;
        const entry = state.toolBlocks.get(data.index);
        if (!entry) return;
        const args = data.delta?.message?.tool_calls?.function?.arguments;
        if (typeof args === "string" && args.length > 0) {
          events.push({ type: "tool_input_delta", index: entry.blockIndex, partialJson: args });
        }
        return;
      }
      case "tool-call-end": {
        if (typeof data.index !== "number") return;
        const entry = state.toolBlocks.get(data.index);
        if (!entry) return;
        events.push({ type: "content_block_stop", index: entry.blockIndex });
        state.toolBlocks.delete(data.index);
        return;
      }
      case "message-end": {
        if (state.toolPlanOpen && state.toolPlanIndex != null) {
          events.push({ type: "content_block_stop", index: state.toolPlanIndex });
          state.toolPlanOpen = false;
          state.toolPlanIndex = null;
        }
        if (data.delta?.error) {
          events.push({
            type: "error",
            error: { type: "api_error", message: data.delta.error }
          });
          state.done = true;
          return;
        }
        const stopReason = mapCohereFinishToIR(data.delta?.finish_reason);
        const tokens = data.delta?.usage?.tokens;
        events.push({
          type: "message_delta",
          stopReason,
          ...tokens ? {
            usage: {
              inputTokens: tokens.input_tokens ?? 0,
              outputTokens: tokens.output_tokens ?? 0
            }
          } : {}
        });
        events.push({ type: "message_stop" });
        state.done = true;
        return;
      }
      default:
        return;
    }
  }
  function extractCohereDataLine(frame) {
    const lines = frame.split("\n");
    for (const line of lines) {
      if (line.startsWith("data: ")) return line.slice(6);
      if (line.startsWith("data:")) return line.slice(5).trimStart();
    }
    return null;
  }
  function createStreamSerializer5(ctx) {
    const state = {
      messageId: `msg_${ctx.requestId}`,
      // Cohere numbers text blocks and tool calls each from 0.
      nextContentIndex: 0,
      nextToolIndex: 0,
      // IR block index → { cohereIndex, kind }
      blocks: /* @__PURE__ */ new Map(),
      done: false,
      inputTokens: 0,
      outputTokens: 0,
      pendingFinish: "COMPLETE"
    };
    function emitFrame2(data) {
      return `data: ${JSON.stringify(data)}

`;
    }
    return {
      process(events) {
        let out = "";
        for (const event of events) {
          if (state.done) break;
          out += serializeCohereStreamEvent(event, state, emitFrame2);
        }
        return out;
      },
      flush() {
        state.done = true;
        return "";
      }
    };
  }
  function serializeCohereStreamEvent(event, state, emitFrame2) {
    switch (event.type) {
      case "message_start":
        if (event.id) state.messageId = event.id;
        if (typeof event.usage.inputTokens === "number") state.inputTokens = event.usage.inputTokens;
        if (typeof event.usage.outputTokens === "number") state.outputTokens = event.usage.outputTokens;
        return emitFrame2({
          type: "message-start",
          id: state.messageId,
          delta: { message: { role: "assistant" } }
        });
      case "content_block_start": {
        if (event.block.type === "text") {
          const cohereIndex = state.nextContentIndex++;
          state.blocks.set(event.index, { cohereIndex, kind: "text" });
          return emitFrame2({
            type: "content-start",
            index: cohereIndex,
            delta: { message: { content: { type: "text", text: "" } } }
          });
        }
        if (event.block.type === "tool_use") {
          const cohereIndex = state.nextToolIndex++;
          state.blocks.set(event.index, { cohereIndex, kind: "tool_use" });
          return emitFrame2({
            type: "tool-call-start",
            index: cohereIndex,
            delta: {
              message: {
                tool_calls: {
                  id: event.block.id,
                  type: "function",
                  function: { name: event.block.name, arguments: "" }
                }
              }
            }
          });
        }
        state.blocks.set(event.index, { cohereIndex: 0, kind: "thinking" });
        return "";
      }
      case "text_delta": {
        const entry = state.blocks.get(event.index);
        if (!entry || entry.kind !== "text") return "";
        return emitFrame2({
          type: "content-delta",
          index: entry.cohereIndex,
          delta: { message: { content: { text: event.text } } }
        });
      }
      case "tool_input_delta": {
        const entry = state.blocks.get(event.index);
        if (!entry || entry.kind !== "tool_use") return "";
        return emitFrame2({
          type: "tool-call-delta",
          index: entry.cohereIndex,
          delta: { message: { tool_calls: { function: { arguments: event.partialJson } } } }
        });
      }
      case "thinking_signature":
        return "";
      case "thinking_delta": {
        const entry = state.blocks.get(event.index);
        if (!entry || entry.kind !== "thinking") return "";
        return emitFrame2({
          type: "tool-plan-delta",
          delta: { message: { tool_plan: event.text } }
        });
      }
      case "content_block_stop": {
        const entry = state.blocks.get(event.index);
        if (!entry) return "";
        state.blocks.delete(event.index);
        if (entry.kind === "text") {
          return emitFrame2({ type: "content-end", index: entry.cohereIndex });
        }
        if (entry.kind === "tool_use") {
          return emitFrame2({ type: "tool-call-end", index: entry.cohereIndex });
        }
        return "";
      }
      case "message_delta":
        if (typeof event.usage?.inputTokens === "number") state.inputTokens = event.usage.inputTokens;
        if (typeof event.usage?.outputTokens === "number") state.outputTokens = event.usage.outputTokens;
        if (event.stopReason) state.pendingFinish = mapIRStopToCohere(event.stopReason);
        return "";
      case "message_stop":
        state.done = true;
        return emitFrame2({
          type: "message-end",
          delta: {
            finish_reason: state.pendingFinish,
            usage: {
              tokens: {
                input_tokens: state.inputTokens,
                output_tokens: state.outputTokens
              }
            }
          }
        });
      case "error":
        state.done = true;
        return emitFrame2({
          type: "message-end",
          delta: {
            finish_reason: "ERROR",
            error: event.error.message
          }
        });
    }
  }

  // src/translate/stop-sequences.ts
  function firstMatch(text, stops) {
    let best = null;
    let bestEnd = Infinity;
    for (const sequence of stops) {
      const start = text.indexOf(sequence);
      if (start < 0) continue;
      const end = start + sequence.length;
      if (end < bestEnd || end === bestEnd && best && start < best.start) {
        best = { start, sequence };
        bestEnd = end;
      }
    }
    return best;
  }
  function possibleStart(text, stops) {
    let longest = 0;
    for (const sequence of stops) {
      for (let n = Math.min(sequence.length - 1, text.length); n > longest; n--) {
        if (text.endsWith(sequence.slice(0, n))) {
          longest = n;
          break;
        }
      }
    }
    return longest;
  }
  function cutResponse(ir, stops) {
    for (const [i, block] of ir.content.entries()) {
      if (block.type !== "text") continue;
      const match = firstMatch(block.text, stops);
      if (!match) continue;
      return {
        ...ir,
        content: [...ir.content.slice(0, i), { ...block, text: block.text.slice(0, match.start) }],
        stopReason: "stop_sequence",
        stopSequence: match.sequence
      };
    }
    return ir;
  }
  function createStreamCutter(stops) {
    const held = /* @__PURE__ */ new Map();
    const open = /* @__PURE__ */ new Set();
    let cutAt = null;
    function release(out, index) {
      const text = held.get(index);
      held.delete(index);
      if (text) out.push({ type: "text_delta", index, text });
    }
    function step(event, out) {
      switch (event.type) {
        case "content_block_start":
          if (cutAt !== null) return;
          open.add(event.index);
          if (event.block.type === "text") held.set(event.index, "");
          out.push(event);
          return;
        case "text_delta": {
          if (!open.has(event.index)) return;
          const text = (held.get(event.index) ?? "") + event.text;
          const match = cutAt === null ? firstMatch(text, stops) : null;
          if (match) {
            cutAt = match.sequence;
            held.set(event.index, text.slice(0, match.start));
            release(out, event.index);
            open.delete(event.index);
            out.push({ type: "content_block_stop", index: event.index });
            return;
          }
          const wait = cutAt === null ? possibleStart(text, stops) : 0;
          held.set(event.index, text.slice(text.length - wait));
          if (text.length > wait) out.push({ type: "text_delta", index: event.index, text: text.slice(0, text.length - wait) });
          return;
        }
        case "content_block_stop":
          if (!open.delete(event.index)) return;
          release(out, event.index);
          out.push(event);
          return;
        case "tool_input_delta":
        case "thinking_delta":
        case "thinking_signature":
          if (open.has(event.index)) out.push(event);
          return;
        case "message_delta":
          for (const index of [...held.keys()]) release(out, index);
          out.push(cutAt !== null && event.stopReason ? { ...event, stopReason: "stop_sequence", stopSequence: cutAt } : event);
          return;
        case "message_stop":
        case "error":
          for (const index of [...held.keys()]) release(out, index);
          out.push(event);
          return;
        default:
          out.push(event);
      }
    }
    return (events) => {
      const out = [];
      for (const event of events) step(event, out);
      return out;
    };
  }

  // src/translate/index.ts
  registerAdapter(anthropicAdapter);
  registerAdapter(openaiAdapter);
  registerAdapter(openaiResponsesAdapter);
  registerAdapter(geminiAdapter);
  registerAdapter(cohereAdapter);
  var sourceAdapter = (ctx) => getAdapter(ctx.srcDialect ?? ctx.srcFamily);
  var destinationAdapter = (ctx) => getAdapter(ctx.dstDialect ?? ctx.dstFamily);
  function createTranslationContext(request) {
    const srcFamily = familyOf(request.srcProviderId);
    const dstFamily = familyOf(request.dstProviderId);
    const srcDialect = dialectOfRequest(request.srcProviderId, request.url);
    const dstDialect = dialectForDestination(request);
    if (!srcFamily || !dstFamily || !srcDialect || !dstDialect) return null;
    const ctx = {
      srcFamily,
      dstFamily,
      srcDialect,
      dstDialect,
      srcModel: request.srcModel || void 0,
      dstModel: request.dstModel,
      // Tells providers of one family apart: only OpenAI itself wants
      // max_completion_tokens, for one.
      dstProviderId: request.dstProviderId,
      isStreaming: request.isStreaming,
      requestId: request.requestId
    };
    ctx.stopSequences = stopSequencesToCut(ctx, request.body);
    if (request.body) {
      try {
        Object.assign(ctx, sourceAdapter(ctx).requestContext?.(request.body));
      } catch {
      }
    }
    return ctx;
  }
  function translateRequest(ctx, body) {
    const src = sourceAdapter(ctx);
    const dst = destinationAdapter(ctx);
    const ir = src.parseRequest(body);
    if (ctx.isStreaming) ir.stream = true;
    return dst.serializeRequest(ctx, ir);
  }
  function adapterForUrl(providerId, url) {
    const dialect = dialectOfRequest(providerId, url);
    return dialect && hasAdapter(dialect) ? getAdapter(dialect) : void 0;
  }
  function rewriteRequestModel(ctx, body) {
    if (!isModelPinnableRequest(ctx.url)) return body;
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return body;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return body;
    const request = parsed;
    if (request.model === ctx.dstModel) return body;
    const adapter = adapterForUrl(ctx.dstProviderId, ctx.url);
    if (adapter?.rewriteUrlModel?.(ctx.url, ctx.dstModel) != null) return body;
    request.model = ctx.dstModel;
    if (adapter?.shapeRequestForModel && adapter.matchesChatEndpoint(ctx.url)) {
      adapter.shapeRequestForModel(request, { dstModel: ctx.dstModel, dstProviderId: ctx.dstProviderId });
    }
    return JSON.stringify(request);
  }
  function translateResponse(ctx, body) {
    const dst = destinationAdapter(ctx);
    const src = sourceAdapter(ctx);
    const ir = dst.parseResponse(body);
    return src.serializeResponse(ctx, ctx.stopSequences?.length && !isIRError(ir) ? cutResponse(ir, ctx.stopSequences) : ir);
  }
  function stopSequencesToCut(ctx, body) {
    if (!body) return void 0;
    let stops;
    try {
      stops = sourceAdapter(ctx).parseRequest(body).stopSequences?.filter((s) => typeof s === "string" && s.length > 0);
    } catch {
      return void 0;
    }
    if (!stops?.length) return void 0;
    return destinationAdapter(ctx).acceptedStopSequences(ctx, stops).length < stops.length ? stops : void 0;
  }
  function translateErrorResponse(ctx, body, status) {
    const dst = destinationAdapter(ctx);
    const src = sourceAdapter(ctx);
    let ir;
    try {
      ir = dst.parseResponse(body);
    } catch {
      return null;
    }
    if (!isIRError(ir)) return null;
    if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
      ir = { error: { ...ir.error, status } };
    }
    return src.serializeResponse(ctx, ir);
  }
  function createStreamTranslator(ctx) {
    const dst = destinationAdapter(ctx);
    const src = sourceAdapter(ctx);
    const parser = dst.createStreamParser();
    const serializer = src.createStreamSerializer(ctx);
    const cut = ctx.stopSequences?.length ? createStreamCutter(ctx.stopSequences) : (events) => events;
    return {
      process(chunk) {
        const events = cut(parser.process(chunk));
        return serializer.process(events);
      },
      flush() {
        const trailing = cut(parser.flush());
        let out = serializer.process(trailing);
        out += serializer.flush();
        return out;
      }
    };
  }

  // src/translate/url-fallback.ts
  var DEFAULT_PORTS = { "http:": "80", "https:": "443" };
  var SCHEME_RE = /^([A-Za-z][A-Za-z0-9+.-]*):/;
  var ENCODE_SET_RE = /["<>`{}^|]/;
  var BAD_PERCENT_RE = /%(?![0-9A-Fa-f]{2})/;
  var USERINFO_RE = /^[A-Za-z0-9\-._~!$&'()*+,%]*$/;
  var HOST_CHARS_RE = /^[a-z0-9.-]+$/;
  var NUMERIC_LABEL_RE = /^(?:0x[0-9a-f]*|[0-9]+)$/;
  var IPV4_OCTET_RE = /^(?:0|[1-9][0-9]{0,2})$/;
  var PORT_RE = /^[1-9][0-9]{0,4}$/;
  var DOT_SEGMENT_RE = /^(?:\.|%2e){1,2}$/i;
  var IPV6_CHARS_RE = /^[0-9A-Fa-f:]+$/;
  var IPV6_GROUP_RE = /^[0-9A-Fa-f]{1,4}$/;
  function invalid(reason) {
    throw new TypeError(`Invalid URL: ${reason}`);
  }
  function parsePort(raw, protocol) {
    if (!PORT_RE.test(raw) || Number(raw) > 65535) invalid("bad port");
    return raw === DEFAULT_PORTS[protocol] ? "" : raw;
  }
  function parseIPv6(s) {
    if (!IPV6_CHARS_RE.test(s)) invalid("unsupported IPv6 literal");
    const groups = (part) => {
      if (part === "") return [];
      return part.split(":").map((g) => {
        if (!IPV6_GROUP_RE.test(g)) invalid("bad IPv6 group");
        return parseInt(g, 16);
      });
    };
    const dbl = s.indexOf("::");
    if (dbl === -1) {
      const pieces = groups(s);
      if (pieces.length !== 8) invalid("bad IPv6 length");
      return pieces;
    }
    if (s.indexOf("::", dbl + 1) !== -1) invalid("multiple :: in IPv6");
    const head = groups(s.slice(0, dbl));
    const tail = groups(s.slice(dbl + 2));
    if (head.length + tail.length > 7) invalid("bad IPv6 length");
    const zeros = [];
    for (let i = head.length + tail.length; i < 8; i++) zeros.push(0);
    return [...head, ...zeros, ...tail];
  }
  function serializeIPv6(pieces) {
    let compress = -1;
    let bestLen = 1;
    for (let i = 0; i < 8; ) {
      if (pieces[i] !== 0) {
        i++;
        continue;
      }
      let j = i;
      while (j < 8 && pieces[j] === 0) j++;
      if (j - i > bestLen) {
        bestLen = j - i;
        compress = i;
      }
      i = j;
    }
    let out = "";
    let ignore0 = false;
    for (let i = 0; i < 8; i++) {
      if (ignore0 && pieces[i] === 0) continue;
      ignore0 = false;
      if (i === compress) {
        out += i === 0 ? "::" : ":";
        ignore0 = true;
        continue;
      }
      out += pieces[i].toString(16);
      if (i !== 7) out += ":";
    }
    return out;
  }
  function parseDomainOrIPv4(raw) {
    if (raw === "") invalid("empty host");
    const host = raw.toLowerCase();
    if (!HOST_CHARS_RE.test(host)) invalid("unsupported character in host");
    const labels = host.split(".");
    for (const label of labels) {
      if (label === "") invalid("empty host label");
      if (label.length > 63) invalid("host label too long");
      if (label.startsWith("-") || label.endsWith("-")) invalid("hyphen at host label edge");
      if (label.startsWith("xn--")) invalid("punycode host label");
    }
    if (NUMERIC_LABEL_RE.test(labels[labels.length - 1])) {
      const canonical = labels.length === 4 && labels.every((l) => IPV4_OCTET_RE.test(l) && Number(l) <= 255);
      if (!canonical) invalid("non-canonical IPv4 host");
    }
    return host;
  }
  function parse(input) {
    for (let i = 0; i < input.length; i++) {
      const c = input.charCodeAt(i);
      if (c <= 32 || c >= 127) invalid("whitespace, control or non-ASCII character");
    }
    if (input.includes("\\")) invalid("backslash");
    if (ENCODE_SET_RE.test(input)) invalid("character that would be percent-encoded");
    if (BAD_PERCENT_RE.test(input)) invalid("malformed percent-escape");
    const scheme = SCHEME_RE.exec(input);
    if (!scheme) invalid("missing scheme");
    const protocol = `${scheme[1].toLowerCase()}:`;
    if (protocol !== "http:" && protocol !== "https:") invalid("unsupported scheme");
    let rest = input.slice(scheme[0].length);
    if (!rest.startsWith("//")) invalid("missing // after scheme");
    rest = rest.slice(2);
    const authorityEnd = rest.search(/[/?#]/);
    const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
    let tail = authorityEnd === -1 ? "" : rest.slice(authorityEnd);
    let username = "";
    let password = "";
    let hostPort = authority;
    const at = authority.indexOf("@");
    if (at !== -1) {
      if (authority.indexOf("@", at + 1) !== -1) invalid("multiple @ in authority");
      const userinfo = authority.slice(0, at);
      hostPort = authority.slice(at + 1);
      const colon = userinfo.indexOf(":");
      username = colon === -1 ? userinfo : userinfo.slice(0, colon);
      password = colon === -1 ? "" : userinfo.slice(colon + 1);
      if (username === "") invalid("empty username");
      if (!USERINFO_RE.test(username) || !USERINFO_RE.test(password)) {
        invalid("unsupported character in userinfo");
      }
    }
    let hostname;
    let port = "";
    if (hostPort.startsWith("[")) {
      const close = hostPort.indexOf("]");
      if (close === -1) invalid("unterminated IPv6 literal");
      hostname = `[${serializeIPv6(parseIPv6(hostPort.slice(1, close)))}]`;
      const after = hostPort.slice(close + 1);
      if (after !== "") {
        if (!after.startsWith(":")) invalid("unexpected text after IPv6 literal");
        port = parsePort(after.slice(1), protocol);
      }
    } else {
      const colon = hostPort.indexOf(":");
      if (colon !== -1) port = parsePort(hostPort.slice(colon + 1), protocol);
      hostname = parseDomainOrIPv4(colon === -1 ? hostPort : hostPort.slice(0, colon));
    }
    let fragment = null;
    const hashAt = tail.indexOf("#");
    if (hashAt !== -1) {
      fragment = tail.slice(hashAt + 1);
      tail = tail.slice(0, hashAt);
    }
    let query = null;
    const queryAt = tail.indexOf("?");
    if (queryAt !== -1) {
      query = tail.slice(queryAt + 1);
      tail = tail.slice(0, queryAt);
    }
    if (query !== null && query.includes("'")) invalid("' in query");
    const pathname = tail === "" ? "/" : tail;
    for (const segment of pathname.split("/")) {
      if (DOT_SEGMENT_RE.test(segment)) invalid("dot segment in path");
    }
    return { protocol, username, password, hostname, port, pathname, query, fragment };
  }
  var FallbackURL = class _FallbackURL {
    href;
    origin;
    protocol;
    username;
    password;
    host;
    hostname;
    port;
    pathname;
    search;
    hash;
    constructor(input, base) {
      if (base !== void 0) invalid("base URLs are not supported");
      const p = parse(String(input));
      this.protocol = p.protocol;
      this.username = p.username;
      this.password = p.password;
      this.hostname = p.hostname;
      this.port = p.port;
      this.host = p.port ? `${p.hostname}:${p.port}` : p.hostname;
      this.pathname = p.pathname;
      this.search = p.query ? `?${p.query}` : "";
      this.hash = p.fragment ? `#${p.fragment}` : "";
      this.origin = `${p.protocol}//${this.host}`;
      const userinfo = p.username || p.password ? `${p.username}${p.password ? `:${p.password}` : ""}@` : "";
      this.href = `${p.protocol}//${userinfo}${this.host}${p.pathname}` + (p.query !== null ? `?${p.query}` : "") + (p.fragment !== null ? `#${p.fragment}` : "");
      Object.freeze(this);
    }
    static canParse(input, base) {
      try {
        new _FallbackURL(input, base);
        return true;
      } catch {
        return false;
      }
    }
    toString() {
      return this.href;
    }
    toJSON() {
      return this.href;
    }
  };
  function installURLFallback(target = globalThis) {
    if (typeof target.URL !== "undefined") return false;
    Object.defineProperty(target, "URL", {
      value: FallbackURL,
      writable: true,
      configurable: true,
      enumerable: false
    });
    return true;
  }

  // src/list-models.ts
  var ENDPOINTS = {
    openai: { path: "/v1/models", method: "GET" },
    anthropic: {
      path: "/v1/models",
      method: "GET",
      headers: { "anthropic-version": "2023-06-01" }
    },
    gemini: { path: "/v1beta/models", method: "GET" },
    mistral: { path: "/v1/models", method: "GET" },
    cohere: { path: "/v1/models", method: "GET" },
    xai: { path: "/v1/models", method: "GET" },
    deepseek: { path: "/models", method: "GET" },
    groq: { path: "/openai/v1/models", method: "GET" },
    together: { path: "/v1/models", method: "GET" },
    fireworks: { path: "/inference/v1/models", method: "GET" },
    openrouter: { path: "/v1/models", method: "GET" },
    azure_openai: { path: "/openai/models?api-version=2024-10-21", method: "GET" },
    ollama: { path: "/api/tags", method: "GET" },
    lm_studio: { path: "/v1/models", method: "GET" }
  };
  function getListModelsEndpoint(providerId) {
    return ENDPOINTS[providerId] ?? null;
  }
  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }
  function asRecord(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  }
  function asString(value) {
    return typeof value === "string" && value.length > 0 ? value : void 0;
  }
  function asNumber(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function asBool(value) {
    return typeof value === "boolean" ? value : void 0;
  }
  function supported(value) {
    return asBool(value) ?? asBool(asRecord(value)?.supported);
  }
  function parseOpenAiData(providerId, body) {
    const root = asRecord(body);
    const data = root ? asArray(root.data) : asArray(body);
    const out = [];
    for (const entry of data) {
      const m = asRecord(entry);
      if (!m) continue;
      const id = asString(m.id);
      if (!id) continue;
      out.push({
        id,
        providerId,
        displayName: asString(m.display_name) ?? asString(m.name),
        contextWindow: asNumber(m.context_length) ?? asNumber(m.context_window) ?? asNumber(m.max_context_length),
        raw: entry
      });
    }
    return out;
  }
  function parseAnthropic(providerId, body) {
    const root = asRecord(body);
    if (!root) return [];
    const out = [];
    for (const entry of asArray(root.data)) {
      const m = asRecord(entry);
      if (!m) continue;
      const id = asString(m.id);
      if (!id) continue;
      const caps = asRecord(m.capabilities);
      const capabilities = {};
      if (caps) {
        const vision = supported(caps.vision) ?? supported(caps.image_input);
        if (vision !== void 0) capabilities.vision = vision;
        const thinking = supported(caps.thinking) ?? supported(caps.reasoning);
        if (thinking !== void 0) capabilities.reasoning = thinking;
        const structured = supported(caps.structured_outputs);
        if (structured !== void 0) capabilities.structuredOutput = structured;
      }
      out.push({
        id,
        providerId,
        displayName: asString(m.display_name),
        contextWindow: asNumber(m.max_input_tokens),
        capabilities: Object.keys(capabilities).length > 0 ? capabilities : void 0,
        raw: entry
      });
    }
    return out;
  }
  function parseGemini(providerId, body) {
    const root = asRecord(body);
    if (!root) return [];
    const out = [];
    for (const entry of asArray(root.models)) {
      const m = asRecord(entry);
      if (!m) continue;
      const fullName = asString(m.name);
      if (!fullName) continue;
      const id = fullName.startsWith("models/") ? fullName.slice("models/".length) : fullName;
      const methods = asArray(m.supportedGenerationMethods).filter((s) => typeof s === "string");
      if (methods.length > 0 && !methods.includes("generateContent")) continue;
      const capabilities = {};
      const thinking = asBool(m.thinking);
      if (thinking !== void 0) capabilities.reasoning = thinking;
      out.push({
        id,
        providerId,
        displayName: asString(m.displayName),
        contextWindow: asNumber(m.inputTokenLimit),
        capabilities: Object.keys(capabilities).length > 0 ? capabilities : void 0,
        raw: entry
      });
    }
    return out;
  }
  function parseCohere(providerId, body) {
    const root = asRecord(body);
    if (!root) return [];
    const out = [];
    for (const entry of asArray(root.models)) {
      const m = asRecord(entry);
      if (!m) continue;
      const id = asString(m.name);
      if (!id) continue;
      const endpoints = asArray(m.endpoints).filter((s) => typeof s === "string");
      if (endpoints.length > 0 && !endpoints.includes("chat")) continue;
      const features = asArray(m.features).filter((s) => typeof s === "string");
      const capabilities = {};
      if (features.includes("tools")) capabilities.tools = true;
      if (features.includes("vision") || features.includes("image_input")) capabilities.vision = true;
      out.push({
        id,
        providerId,
        contextWindow: asNumber(m.context_length),
        capabilities: Object.keys(capabilities).length > 0 ? capabilities : void 0,
        raw: entry
      });
    }
    return out;
  }
  function parseOllama(providerId, body) {
    const root = asRecord(body);
    if (!root) return [];
    const out = [];
    for (const entry of asArray(root.models)) {
      const m = asRecord(entry);
      if (!m) continue;
      const id = asString(m.name) ?? asString(m.model);
      if (!id) continue;
      const details = asRecord(m.details);
      out.push({
        id,
        providerId,
        displayName: id,
        // Ollama's tags endpoint doesn't return context length — left undefined.
        raw: entry,
        ...details && asString(details.parameter_size) ? {} : {}
      });
    }
    return out;
  }
  var PARSERS = {
    // OpenAI-compatible {data: [...]} shape (also covers plain-array providers
    // like Together — parseOpenAiData falls back to treating the body as an
    // array when no .data wrapper is present).
    openai: parseOpenAiData,
    mistral: parseOpenAiData,
    xai: parseOpenAiData,
    deepseek: parseOpenAiData,
    groq: parseOpenAiData,
    together: parseOpenAiData,
    fireworks: parseOpenAiData,
    openrouter: parseOpenAiData,
    azure_openai: parseOpenAiData,
    lm_studio: parseOpenAiData,
    // Custom shapes
    anthropic: parseAnthropic,
    gemini: parseGemini,
    cohere: parseCohere,
    ollama: parseOllama
  };
  function parseModelsList(providerId, body) {
    const parser = PARSERS[providerId];
    if (!parser) return [];
    return parser(providerId, body);
  }
  function modelListRequest(providerId) {
    if (providerId === "azure_openai") return null;
    const endpoint = getListModelsEndpoint(providerId);
    if (!endpoint) return null;
    return { path: endpoint.path + (ONE_PAGE[providerId] ?? ""), headers: endpoint.headers ?? {} };
  }
  var ONE_PAGE = {
    anthropic: "?limit=1000",
    cohere: "?page_size=1000",
    gemini: "?pageSize=1000"
  };
  var NOT_CHAT = /embed|rerank|moderation|whisper|transcri|(?:^|[-_/])tts|speech|audio|realtime|(?:^|[-_/])(?:image|video|guard|ocr)|safeguard|-image|-guard|-ocr|diffusion|flux|sora|dall-e/i;
  var OPENAI_CHAT = /^(?:gpt-\d|o\d|chatgpt-|chat-latest)/i;
  var OPENAI_NOT_CHAT = /-pro\b|codex|search|deep-research|instruct/i;
  var GEMINI_NOT_CHAT = /omni|lyria|banana|robotics|computer-use|antigravity|deep-research|live/i;
  function isChatModel(model) {
    const { id, providerId } = model;
    if (getModel(id)?.providerId === providerId) return true;
    const name = fineTuneBase(id);
    if (NOT_CHAT.test(name)) return false;
    const raw = asRecord(model.raw);
    switch (providerId) {
      case "openai":
        return OPENAI_CHAT.test(name) && !OPENAI_NOT_CHAT.test(name);
      case "gemini": {
        const methods = raw?.supportedGenerationMethods;
        return Array.isArray(methods) && methods.includes("generateContent") && !GEMINI_NOT_CHAT.test(id);
      }
      case "mistral":
        return asBool(asRecord(raw?.capabilities)?.completion_chat) !== false;
      case "fireworks":
        return asBool(raw?.supports_chat) !== false;
      case "together": {
        const type = asString(raw?.type);
        return type === void 0 || type === "chat" || type === "language";
      }
      case "openrouter": {
        const out = asRecord(raw?.architecture)?.output_modalities;
        return !Array.isArray(out) || out.includes("text");
      }
      default:
        return true;
    }
  }
  function chatModels(list) {
    const ids = new Set(list.map((m) => m.id));
    const rank = new Map(MODELS.map((m, i) => [m.id, i]));
    const chat = list.filter((m) => {
      if (!isChatModel(m)) return false;
      const undated = m.id.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");
      return undated === m.id || !ids.has(undated) || rank.has(m.id);
    });
    const known = chat.filter((m) => rank.has(m.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
    return [...known, ...chat.filter((m) => !rank.has(m.id))];
  }

  // src/routing.ts
  var AUTO_ROUTE_MODELS = {
    anthropic: DEFAULT_MODELS.anthropic,
    openai: DEFAULT_MODELS.openai,
    gemini: DEFAULT_MODELS.gemini,
    cohere: DEFAULT_MODELS.cohere,
    // OpenRouter names OpenAI's models with an `openai/` prefix.
    openrouter: `openai/${DEFAULT_MODELS.openai}`
  };
  function autoRouteModelFor(providerId) {
    return Object.prototype.hasOwnProperty.call(AUTO_ROUTE_MODELS, providerId) ? AUTO_ROUTE_MODELS[providerId] : void 0;
  }
  var MAX_LIMIT_WAIT_MS = 60 * 6e4;

  // src/cost.ts
  var LIST_PRICE_TIERS = /* @__PURE__ */ new Set(["auto", "default", "standard", "standard_only", "flex", "batch", "unspecified"]);
  function surcharge(body) {
    const set = (v) => v !== void 0 && v !== null;
    for (const tier of [body.service_tier, body.serviceTier]) {
      if (!set(tier)) continue;
      const name = String(tier).toLowerCase().replace(/^service_tier_/, "");
      if (!LIST_PRICE_TIERS.has(name)) return /^[\w-]{1,20}$/.test(name) ? `the "${name}" service tier` : "this service tier";
    }
    if (set(body.speed) && body.speed !== "standard") return "fast mode";
    if (set(body.inference_geo) && body.inference_geo !== "global") return "replies from a chosen region";
    if (body.background === true) return "replies made in the background";
    return void 0;
  }
  function requestPricing(sent) {
    const model = requestedModel(sent);
    if (isFreeRequest(sent.method, sent.url)) return { model, free: true };
    if (sent.method.toUpperCase() !== "POST" || !isGenerationUrl(sent.url)) return { model, unpriced: "this kind of request" };
    let body;
    try {
      body = sent.bodyEncoding ? void 0 : JSON.parse(sent.body ?? "");
    } catch {
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) return { model, unpriced: "a request it can't read" };
    if (!model) return { model, unpriced: "a request that names no model" };
    const unpriced = surcharge(body);
    return unpriced ? { model, unpriced } : { model };
  }
  function pricedModel(model, providerId) {
    const undated = (id) => id.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "");
    const entry = getModel(model) ?? MODELS.find((m) => undated(m.id) === undated(model));
    return entry?.providerId === providerId && entry.prices ? entry : void 0;
  }
  function costOf(usage, call, at) {
    if (isLocalServerProvider(call.providerId)) return { microDollars: 0, covered: "local" };
    if (call.authMethod === "oauth") return { microDollars: 0, covered: "subscription" };
    if (call.free) return { microDollars: 0 };
    if (call.unpriced) return null;
    const entry = call.model ? pricedModel(call.model, call.providerId) : void 0;
    const price = entry && priceFor(entry.id, at, usage.inputTokens);
    if (!price) return null;
    const { cacheReadTokens: read = 0, cacheWriteTokens: write = 0, cacheWriteLongTokens: long = 0 } = usage;
    const cost = (usage.inputTokens - read - write - long) * price.input + read * price.cacheRead + write * (price.cacheWrite ?? price.input) + long * (price.cacheWriteLong ?? price.cacheWrite ?? price.input) + usage.outputTokens * price.output;
    return { microDollars: Math.ceil(Number(cost.toFixed(6))) };
  }

  // src/translate/mobile-entry.ts
  var urlImpl = installURLFallback() ? "fallback" : "native";
  var streams = /* @__PURE__ */ new Map();
  var ccRewriters = /* @__PURE__ */ new Map();
  var nextHandle = 1;
  function orRefusal(make) {
    try {
      return JSON.stringify({ body: make() });
    } catch (err) {
      if (err instanceof TranslationError) return JSON.stringify({ error: { code: err.code, message: err.message } });
      throw err;
    }
  }
  var bridge = {
    translateRequest(ctxJson, body) {
      const ctx = JSON.parse(ctxJson);
      return translateRequest(ctx, body);
    },
    tryTranslateRequest(ctxJson, body) {
      return orRefusal(() => translateRequest(JSON.parse(ctxJson), body));
    },
    translateResponse(ctxJson, body) {
      const ctx = JSON.parse(ctxJson);
      return translateResponse(ctx, body);
    },
    createStreamTranslator(ctxJson) {
      const ctx = JSON.parse(ctxJson);
      const handle = nextHandle++;
      streams.set(handle, createStreamTranslator(ctx));
      return handle;
    },
    processStreamChunk(handle, chunk) {
      const s = streams.get(handle);
      if (!s) throw new Error(`byoky: unknown stream handle ${handle}`);
      return s.process(chunk);
    },
    flushStreamTranslator(handle) {
      const s = streams.get(handle);
      if (!s) throw new Error(`byoky: unknown stream handle ${handle}`);
      const out = s.flush();
      streams.delete(handle);
      return out;
    },
    releaseStreamTranslator(handle) {
      streams.delete(handle);
    },
    shouldTranslate(srcProviderId, dstProviderId) {
      return shouldTranslate(srcProviderId, dstProviderId);
    },
    sameFamily(srcProviderId, dstProviderId) {
      return sameFamily(srcProviderId, dstProviderId);
    },
    buildTranslationContext(srcProviderId, dstProviderId, srcModel, dstModel, isStreaming, requestId, body, url) {
      const ctx = createTranslationContext({ srcProviderId, dstProviderId, srcModel, dstModel, isStreaming, requestId, body, url });
      if (!ctx) throw new Error(`byoky: no translation from provider "${srcProviderId}" to "${dstProviderId}"`);
      return JSON.stringify(ctx);
    },
    needsTranslation(srcProviderId, dstProviderId, dstModel, url, body) {
      return needsTranslation({ srcProviderId, dstProviderId, dstModel, url, body });
    },
    rewriteTranslatedUrl(ctxJson, overrideBaseUrl) {
      const ctx = JSON.parse(ctxJson);
      if (!ctx.dstProviderId) return null;
      return rewriteProxyUrl(ctx.dstProviderId, ctx.dstModel, ctx.isStreaming, overrideBaseUrl || void 0, ctx.dstDialect);
    },
    rewriteSwappedUrl(srcProviderId, url, dstProviderId, model, stream, overrideBaseUrl) {
      return rewriteProxyUrl(dstProviderId, model, stream, overrideBaseUrl || void 0, dialectOfRequest(srcProviderId, url) ?? void 0);
    },
    rewriteProxyUrl(dstProviderId, model, stream, overrideBaseUrl) {
      const override = overrideBaseUrl && overrideBaseUrl.length > 0 ? overrideBaseUrl : void 0;
      return rewriteProxyUrl(dstProviderId, model, stream, override);
    },
    isChatEndpoint(providerId, url) {
      const family = familyOf(providerId);
      return family ? isChatCompletionsEndpoint(family, url) : false;
    },
    getModelsForProvider(providerId) {
      const list = modelsForProvider(providerId).map((m) => ({
        id: m.id,
        displayName: m.displayName,
        contextWindow: m.contextWindow,
        maxOutput: m.maxOutput,
        capabilities: m.capabilities
      }));
      return JSON.stringify(list);
    },
    describeModel(modelId) {
      const m = findModel(modelId);
      if (!m) return null;
      return JSON.stringify({
        id: m.id,
        providerId: m.providerId,
        family: m.family,
        displayName: m.displayName,
        contextWindow: m.contextWindow,
        maxOutput: m.maxOutput,
        capabilities: m.capabilities
      });
    },
    modelListRequest(providerId) {
      const request = modelListRequest(providerId);
      return request && JSON.stringify(request);
    },
    parseModelList(providerId, body) {
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        return null;
      }
      const models = chatModels(parseModelsList(providerId, parsed));
      return models.length > 0 ? JSON.stringify(models.map(({ id, displayName }) => ({ id, displayName: displayName ?? id }))) : null;
    },
    detectRequestCapabilities(body) {
      return JSON.stringify(detectRequestCapabilities(body));
    },
    prepareClaudeCodeBody(body) {
      const { body: rewritten, toolNameMap } = rewriteToolNamesForClaudeCode(body);
      const withSystem = injectClaudeCodeSystemPrompt(rewritten, { relocateExisting: true });
      return JSON.stringify({ body: withSystem ?? "", toolNameMap });
    },
    createClaudeCodeSSERewriter(mapJson) {
      const map = JSON.parse(mapJson);
      const handle = nextHandle++;
      ccRewriters.set(handle, createToolNameSSERewriter(map));
      return handle;
    },
    processClaudeCodeSSE(handle, chunk) {
      const r = ccRewriters.get(handle);
      if (!r) throw new Error(`byoky: unknown Claude Code SSE handle ${handle}`);
      return r.process(chunk);
    },
    flushClaudeCodeSSE(handle) {
      const r = ccRewriters.get(handle);
      if (!r) throw new Error(`byoky: unknown Claude Code SSE handle ${handle}`);
      const out = r.flush();
      ccRewriters.delete(handle);
      return out;
    },
    releaseClaudeCodeSSE(handle) {
      ccRewriters.delete(handle);
    },
    rewriteClaudeCodeJSONBody(mapJson, body) {
      const map = JSON.parse(mapJson);
      return rewriteToolNamesInJSONBody(body, map);
    },
    translateErrorResponse(ctxJson, body, status) {
      const ctx = JSON.parse(ctxJson);
      return translateErrorResponse(ctx, body, typeof status === "number" ? status : void 0);
    },
    autoRouteModelFor(providerId) {
      return autoRouteModelFor(providerId) ?? null;
    },
    costOf(usageJson, providerId, model, authMethod, atMs) {
      const cost = costOf(JSON.parse(usageJson), { providerId, model: model ?? void 0, authMethod }, new Date(atMs));
      return cost && JSON.stringify(cost);
    },
    requestPricing(method, url, body, encoded) {
      return JSON.stringify(requestPricing({ method, url, body: body ?? void 0, ...encoded ? { bodyEncoding: "base64" } : {} }));
    },
    rewriteRequestModel(dstProviderId, url, body, model) {
      return orRefusal(() => rewriteRequestModel({ dstProviderId, dstModel: model, url }, body));
    },
    version: "0.5.3",
    urlImpl
  };
  globalThis.BYOKY_TRANSLATE = bridge;
})();
