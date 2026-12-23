import type { ModelShapingContext, TranslationContext } from '../types.js';
import { TranslationError } from '../types.js';
import type { FamilyAdapter, IRStreamParser, IRStreamSerializer } from '../adapter.js';
import type {
  IRRequest,
  IRMessage,
  IRContentBlock,
  IRResponseOrError,
  IRResponseBlock,
  IRStreamEvent,
  IRStopReason,
  IRImageSource,
  IRDocumentSource,
  IRToolResultContent,
} from '../ir.js';
import { isIRError } from '../ir.js';
import { capMaxTokens, getModel } from '../../models.js';
import { forcedToolInstruction } from './forced-tool.js';

/**
 * Cohere v2 Chat adapter.
 *
 * Endpoint: POST /v2/chat (streaming toggled by body `stream: true`).
 *
 * Key quirks:
 *  - v2 uses OpenAI-style `tools[].function.parameters` (JSON Schema). The v1
 *    `parameter_definitions` shape still surfaces in old tutorials — don't.
 *  - `tool_plan` is pre-tool-call reasoning text; maps to IR thinking with
 *    `toolPlanning: true` so the block round-trips if destination is cohere.
 *  - Streaming event names live in the JSON `type` field, not SSE `event:`
 *    lines. Standard SSE discriminators would see every frame as default.
 *  - Tool-call args ARE deltaed (string fragments) across `tool-call-delta`.
 *  - Stream errors arrive on `message-end` with finish_reason:'ERROR',
 *    not a separate event type.
 *  - Tool results use `role:'tool'` with `tool_call_id`; content shape is
 *    either a plain string or `[{type:'document', document:{data:'...'}}]`.
 *  - `p` / `k` are top_p / top_k (single letters).
 *  - Usage is `usage.tokens.{input,output}_tokens`, distinct from
 *    `usage.billed_units.*` which is for billing.
 *  - `tool_choice` has no 'auto' — omit the field for default behaviour;
 *    only `REQUIRED` and `NONE` are explicit.
 *  - Models that reason and models that don't take different requests, see
 *    cohereReasons.
 *  - An assistant message with tool calls holds no text: what was said
 *    before the call goes into a message of its own.
 */

const CHAT_ENDPOINT = '/v2/chat';

export const cohereAdapter: FamilyAdapter = {
  family: 'cohere',
  chatEndpoint: CHAT_ENDPOINT,

  matchesChatEndpoint(url: string): boolean {
    try {
      const u = new URL(url);
      return u.pathname === CHAT_ENDPOINT || u.pathname.endsWith(CHAT_ENDPOINT);
    } catch {
      return false;
    }
  },

  buildChatUrl(base: string): string {
    return `${base.replace(/\/$/, '')}${CHAT_ENDPOINT}`;
  },

  parseRequest,
  serializeRequest,
  acceptedStopSequences,
  shapeRequestForModel,
  parseResponse,
  serializeResponse,
  createStreamParser,
  createStreamSerializer,
};

// ─── Wire shapes ──────────────────────────────────────────────────────────

interface CohereRequest {
  model?: string;
  stream?: boolean;
  messages?: CohereMessage[];
  tools?: CohereTool[];
  tool_choice?: 'REQUIRED' | 'NONE';
  response_format?: { type: string; json_schema?: unknown };
  temperature?: number;
  max_tokens?: number;
  p?: number;
  k?: number;
  stop_sequences?: string[];
  seed?: number;
  thinking?: { type?: 'enabled' | 'disabled'; token_budget?: number };
}

type CohereMessage =
  | { role: 'system'; content: CohereContent }
  | { role: 'user'; content: CohereContent }
  | {
      role: 'assistant';
      content?: CohereAssistantContent;
      tool_plan?: string;
      tool_calls?: CohereToolCall[];
    }
  | { role: 'tool'; tool_call_id: string; content: CohereToolResultContent };

type CohereContent = string | Array<CohereUserContentPart>;
type CohereUserContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } | string };

type CohereAssistantContent = Array<{ type: 'text'; text: string } | { type: 'thinking'; thinking: string }>;

type CohereToolResultContent =
  | string
  | Array<{ type: 'document'; document: { data: string; id?: string } } | { type: 'text'; text: string }>;

interface CohereToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface CohereTool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: unknown;
  };
}

interface CohereResponse {
  id?: string;
  finish_reason?: CohereFinishReason;
  message?: {
    role?: 'assistant';
    tool_plan?: string;
    tool_calls?: CohereToolCall[];
    content?: CohereAssistantContent;
    citations?: unknown;
  };
  usage?: {
    billed_units?: { input_tokens?: number; output_tokens?: number };
    tokens?: { input_tokens?: number; output_tokens?: number };
  };
  message_error?: string;
}

type CohereFinishReason =
  | 'COMPLETE'
  | 'STOP_SEQUENCE'
  | 'MAX_TOKENS'
  | 'TOOL_CALL'
  | 'ERROR'
  | 'TIMEOUT';

// ─── parseRequest ─────────────────────────────────────────────────────────

function parseRequest(body: string): IRRequest {
  let parsed: CohereRequest;
  try {
    parsed = JSON.parse(body) as CohereRequest;
  } catch (err) {
    throw new TranslationError(
      'INVALID_JSON',
      `Cohere request body is not valid JSON: ${(err as Error).message}`,
    );
  }

  const ir: IRRequest = {
    model: parsed.model,
    system: [],
    messages: [],
  };

  if (Array.isArray(parsed.messages)) {
    ir.messages = translateCohereConversationToIR(parsed.messages, ir);
  }

  if (typeof parsed.temperature === 'number') ir.temperature = parsed.temperature;
  if (typeof parsed.p === 'number') ir.topP = parsed.p;
  if (typeof parsed.k === 'number') ir.topK = parsed.k;
  if (typeof parsed.max_tokens === 'number') ir.maxTokens = parsed.max_tokens;
  if (Array.isArray(parsed.stop_sequences) && parsed.stop_sequences.length > 0) {
    ir.stopSequences = parsed.stop_sequences.slice();
  }
  if (typeof parsed.stream === 'boolean') ir.stream = parsed.stream;

  if (parsed.response_format) {
    if (parsed.response_format.type === 'json_object') {
      if (parsed.response_format.json_schema) {
        ir.responseFormat = { type: 'json_schema', schema: parsed.response_format.json_schema };
      } else {
        ir.responseFormat = { type: 'json' };
      }
    }
  }

  if (Array.isArray(parsed.tools) && parsed.tools.length > 0) {
    ir.tools = parsed.tools
      .filter((t) => t && t.type === 'function' && t.function)
      .map((t) => ({
        name: t.function.name,
        ...(t.function.description ? { description: t.function.description } : {}),
        parameters: t.function.parameters ?? { type: 'object', properties: {} },
      }));
  }

  // Cohere has no 'auto' — omitting is auto. Only REQUIRED / NONE are explicit.
  if (parsed.tool_choice === 'REQUIRED') {
    ir.toolChoice = { type: 'any' };
  } else if (parsed.tool_choice === 'NONE') {
    ir.toolChoice = { type: 'none' };
  }

  if (parsed.thinking && parsed.thinking.type === 'enabled') {
    ir.thinking = {
      enabled: true,
      ...(typeof parsed.thinking.token_budget === 'number'
        ? { budgetTokens: parsed.thinking.token_budget }
        : {}),
    };
  }

  return ir;
}

function translateCohereConversationToIR(
  messages: CohereMessage[],
  ir: IRRequest,
): IRMessage[] {
  const out: IRMessage[] = [];
  let pendingToolResults: IRContentBlock[] = [];

  const flushPending = () => {
    if (pendingToolResults.length === 0) return;
    out.push({ role: 'user', content: pendingToolResults });
    pendingToolResults = [];
  };

  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    switch (m.role) {
      case 'system': {
        const text = flattenCohereContent(m.content);
        if (text) ir.system.push({ text });
        break;
      }
      case 'tool': {
        pendingToolResults.push({
          type: 'tool_result',
          toolUseId: m.tool_call_id,
          content: { kind: 'text', text: flattenCohereToolResultContent(m.content) },
        });
        break;
      }
      case 'user': {
        const blocks = parseCohereUserContent(m.content);
        if (pendingToolResults.length > 0) {
          out.push({ role: 'user', content: [...pendingToolResults, ...blocks] });
          pendingToolResults = [];
        } else {
          out.push({ role: 'user', content: blocks });
        }
        break;
      }
      case 'assistant': {
        flushPending();
        out.push(parseCohereAssistantMessage(m));
        break;
      }
    }
  }

  flushPending();
  return out;
}

function parseCohereUserContent(content: CohereContent): IRContentBlock[] {
  if (typeof content === 'string') {
    return content.length > 0 ? [{ type: 'text', text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const out: IRContentBlock[] = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text' && typeof (part as { text?: unknown }).text === 'string') {
      out.push({ type: 'text', text: (part as { text: string }).text });
    } else if (part.type === 'image_url') {
      const url = extractCohereImageUrl(part.image_url);
      const source = parseImageUrl(url);
      if (source) out.push({ type: 'image', source });
    }
  }
  return out;
}

function parseCohereAssistantMessage(m: Extract<CohereMessage, { role: 'assistant' }>): IRMessage {
  const blocks: IRContentBlock[] = [];

  // tool_plan becomes a thinking block flagged as toolPlanning.
  if (m.tool_plan && m.tool_plan.length > 0) {
    blocks.push({ type: 'thinking', text: m.tool_plan, toolPlanning: true });
  }

  // content is a string, or a list of text and thinking blocks.
  const content: unknown = m.content;
  if (typeof content === 'string') {
    if (content) blocks.push({ type: 'text', text: content });
  } else if (Array.isArray(m.content)) {
    for (const part of m.content) {
      if (!part || typeof part !== 'object') continue;
      if (part.type === 'text' && typeof (part as { text?: unknown }).text === 'string') {
        blocks.push({ type: 'text', text: (part as { text: string }).text });
      } else if (part.type === 'thinking' && typeof (part as { thinking?: unknown }).thinking === 'string') {
        blocks.push({ type: 'thinking', text: (part as { thinking: string }).thinking });
      }
    }
  }

  if (Array.isArray(m.tool_calls)) {
    for (const tc of m.tool_calls) {
      if (!tc || tc.type !== 'function' || !tc.function) continue;
      let input: unknown;
      try {
        input = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        input = { _raw: tc.function.arguments };
      }
      blocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input });
    }
  }

  return { role: 'assistant', content: blocks };
}

function flattenCohereContent(content: CohereContent | undefined): string {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((p) => (p && typeof p === 'object' && p.type === 'text' ? (p as { text?: string }).text ?? '' : ''))
    .filter((s) => s.length > 0)
    .join('\n');
}

function flattenCohereToolResultContent(content: CohereToolResultContent | undefined): string {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((p) => {
      if (!p || typeof p !== 'object') return '';
      if (p.type === 'document' && p.document && typeof p.document.data === 'string') {
        return p.document.data;
      }
      if (p.type === 'text' && typeof (p as { text?: unknown }).text === 'string') {
        return (p as { text: string }).text;
      }
      return '';
    })
    .filter((s) => s.length > 0)
    .join('\n');
}

function extractCohereImageUrl(image_url: { url: string } | string): string {
  if (typeof image_url === 'string') return image_url;
  if (image_url && typeof image_url === 'object' && typeof image_url.url === 'string') {
    return image_url.url;
  }
  return '';
}

function parseImageUrl(url: string): IRImageSource | null {
  if (!url) return null;
  if (url.startsWith('data:')) {
    const match = /^data:([^;,]+);base64,(.+)$/.exec(url);
    if (!match) return null;
    return { kind: 'base64', mediaType: match[1], data: match[2] };
  }
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return { kind: 'url', url };
  }
  return null;
}

// ─── serializeRequest ────────────────────────────────────────────────────

function serializeRequest(ctx: TranslationContext, ir: IRRequest): string {
  if (typeof ir.n === 'number' && ir.n > 1) {
    throw new TranslationError(
      'UNSUPPORTED_FEATURE',
      'Cohere v2 does not support generating multiple completions per request.',
    );
  }

  const messages: CohereMessage[] = [];
  const reasons = cohereReasons(ctx.dstModel);
  const systemParts = ir.system.map((p) => p.text);

  // Models that reason refuse any tool_choice. To force a tool they are told
  // to call it, like the Claude models that refuse one; to forbid tools,
  // none are offered.
  let tools = ir.tools;
  let toolChoice = ir.toolChoice;
  if (reasons && toolChoice) {
    if (toolChoice.type === 'none') tools = undefined;
    else if (toolChoice.type !== 'auto' && tools && tools.length > 0) systemParts.push(forcedToolInstruction(toolChoice));
    toolChoice = undefined;
  }

  // System parts become one leading system message.
  const systemText = systemParts.join('\n\n');
  if (systemText) messages.push({ role: 'system', content: systemText });

  const acceptsImages = cohereAcceptsImages(ctx.dstModel);
  for (const msg of ir.messages) {
    for (const wire of serializeMessageToCohere(msg, ctx.dstModel, acceptsImages)) {
      messages.push(wire);
    }
  }

  const out: CohereRequest = {
    model: ctx.dstModel,
    messages,
  };

  if (typeof ir.maxTokens === 'number') out.max_tokens = capMaxTokens(ir.maxTokens, ctx.dstModel, ctx.dstProviderId);
  if (typeof ir.temperature === 'number') out.temperature = ir.temperature;
  // Cohere documents p as 0.01–0.99 (so the common top_p: 1 is out of
  // range) and k as an integer 0–500.
  if (typeof ir.topP === 'number') out.p = Math.min(0.99, Math.max(0.01, ir.topP));
  if (typeof ir.topK === 'number') out.k = Math.min(500, Math.max(0, Math.round(ir.topK)));
  const stops = acceptedStopSequences(ctx, ir.stopSequences ?? []);
  if (stops.length > 0) out.stop_sequences = stops;
  if (typeof ir.stream === 'boolean') out.stream = ir.stream;

  if (ir.responseFormat?.type === 'json') {
    out.response_format = { type: 'json_object' };
  } else if (ir.responseFormat?.type === 'json_schema') {
    out.response_format = { type: 'json_object', json_schema: ir.responseFormat.schema };
  }

  if (tools && tools.length > 0) {
    out.tools = tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        ...(t.description ? { description: t.description } : {}),
        parameters: t.parameters ?? { type: 'object', properties: {} },
      },
    }));
  }

  if (toolChoice) {
    switch (toolChoice.type) {
      case 'any':
        out.tool_choice = 'REQUIRED';
        break;
      case 'tool':
        // Cohere has no named forced tool. When the named tool is the only
        // one offered (the usual structured-extraction call), REQUIRED means
        // exactly the same. With more tools, downgrading "force tool X" to
        // REQUIRED (any tool) lets the model invoke the wrong tool, which
        // breaks app logic with no signal to the caller: fail loud instead.
        if (tools?.length === 1 && tools[0].name === toolChoice.name) {
          out.tool_choice = 'REQUIRED';
          break;
        }
        throw new TranslationError(
          'UNSUPPORTED_FEATURE',
          'Cohere does not support forcing a specific tool by name.',
        );
      case 'none':
        out.tool_choice = 'NONE';
        break;
      // 'auto' — omit field for default.
    }
  }

  // Cohere's reasoning models think by default, so thinking without a budget
  // (Gemini's dynamic -1) needs no field. The others refuse the parameter
  // and answer without thinking.
  let budget = reasons && ir.thinking?.enabled ? ir.thinking.budgetTokens : undefined;
  // The budget stays below a max_tokens capped at the model's max output.
  if (typeof budget === 'number' && typeof out.max_tokens === 'number' && budget >= out.max_tokens) {
    budget = out.max_tokens - 1;
  }
  if (typeof budget === 'number' && budget > 0) {
    out.thinking = { type: 'enabled', token_budget: budget };
  }

  return JSON.stringify(out);
}

function serializeMessageToCohere(msg: IRMessage, model: string, acceptsImages: boolean): CohereMessage[] {
  if (msg.role === 'user') return serializeUserMessageToCohere(msg, model, acceptsImages);
  return serializeAssistantMessageToCohere(msg, cohereReasons(model));
}

/** "too many stop sequences provided, maximum is 5" (live 2026-12-22). */
function acceptedStopSequences(_ctx: TranslationContext, stops: string[]): string[] {
  return stops.slice(0, 5);
}

/**
 * Whether the destination model takes image input. Most Cohere chat models
 * are text-only; the image-capable ones are Command A Plus and the vision
 * variants (Command A Vision, Aya Vision), so an id missing from the registry
 * is judged by name.
 */
function cohereAcceptsImages(model: string): boolean {
  return getModel(model)?.capabilities.vision ?? /vision|^command-a-plus/i.test(model);
}

function serializeUserMessageToCohere(msg: IRMessage, model: string, acceptsImages: boolean): CohereMessage[] {
  const out: CohereMessage[] = [];
  const userParts: CohereUserContentPart[] = [];
  const toolAttachments: CohereUserContentPart[] = [];

  for (const block of msg.content) {
    switch (block.type) {
      case 'text':
        // "'text' field must not be empty"
        if (block.text) userParts.push({ type: 'text', text: block.text });
        break;
      case 'image': {
        const url = irImageSourceToUrl(block.source);
        if (url) userParts.push({ type: 'image_url', image_url: { url } });
        break;
      }
      case 'document':
        userParts.push({ type: 'text', text: documentText(block.source) });
        break;
      case 'tool_result': {
        // Tool messages take text only. Images a tool returned go into the
        // user message that follows the tool messages. What the model can't
        // take (binary documents; images on a text-only model) is named in
        // the tool text instead of failing the request: the app resends its
        // tool results with every later turn, so a refusal here would end
        // the conversation.
        const images: CohereUserContentPart[] = [];
        const omitted: string[] = [];
        if (block.content.kind === 'blocks') {
          for (const inner of block.content.blocks) {
            if (inner.type === 'image') {
              if (acceptsImages) {
                images.push({ type: 'image_url', image_url: { url: irImageSourceToUrl(inner.source) } });
              } else {
                omitted.push(`[image omitted: ${model} does not accept images]`);
              }
            } else if (inner.type === 'document' && inner.source.kind !== 'text') {
              omitted.push('[document omitted: Cohere does not accept PDF or other binary documents]');
            }
          }
        }
        let text = [flattenIRToolResultContent(block.content), ...omitted].filter((t) => t.length > 0).join('\n');
        if (images.length > 0) {
          if (!text) text = TOOL_ATTACHMENTS_NOTE;
          toolAttachments.push({ type: 'text', text: `Attachments from tool call ${block.toolUseId}:` }, ...images);
        }
        out.push({ role: 'tool', tool_call_id: block.toolUseId, content: text });
        break;
      }
      default:
        break;
    }
  }
  userParts.unshift(...toolAttachments);

  if (userParts.length > 0) {
    if (userParts.every((p) => p.type === 'text')) {
      out.push({
        role: 'user',
        content: userParts.map((p) => (p as { text: string }).text).join('\n'),
      });
    } else {
      out.push({ role: 'user', content: userParts });
    }
  }

  return out;
}

/**
 * One IR assistant message, as one or two of Cohere's. Cohere refuses text in
 * a message with tool calls, so what was said before a call goes ahead of it
 * in a message of its own. (As the call's `tool_plan` or as thinking, which
 * Cohere takes too, a short remark made Command A Reasoning end without an
 * answer in 5 of 12 tries; this way all 18 on three models answered. Live,
 * 2026-12-22.)
 */
function serializeAssistantMessageToCohere(msg: IRMessage, reasons: boolean): CohereMessage[] {
  const content: CohereAssistantContent = [];
  const toolCalls: CohereToolCall[] = [];
  let toolPlan = '';

  for (const block of msg.content) {
    if (block.type === 'text') {
      if (block.text) content.push({ type: 'text', text: block.text });
    } else if (block.type === 'thinking') {
      if (!block.text) continue;
      if (!block.toolPlanning) {
        // The other models take no thinking in the conversation.
        if (reasons) content.push({ type: 'thinking', thinking: block.text });
      } else if (reasons) {
        // Command A Plus refuses tool_plan.
        content.push({ type: 'text', text: block.text });
      } else {
        toolPlan += block.text;
      }
    } else if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id,
        type: 'function',
        function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
      });
    }
  }

  const said = content.some((part) => part.type === 'text');
  const out: CohereMessage[] = [];
  // A message needs content or tool calls: one with nothing left is dropped.
  if (content.length > 0 && (said || toolCalls.length === 0)) out.push({ role: 'assistant', content });
  if (toolCalls.length > 0) {
    out.push({
      role: 'assistant',
      ...(!said && content.length > 0 ? { content } : {}),
      ...(toolPlan ? { tool_plan: toolPlan } : {}),
      tool_calls: toolCalls,
    });
  }
  return out;
}

// ─── Rules by model ──────────────────────────────────────────────────────

/**
 * Whether a Cohere model reasons: Command A Reasoning and Command A Plus, and
 * later ones of their lines. They take thinking in the conversation and a
 * thinking budget, and refuse `tool_choice`; Plus also refuses `tool_plan`
 * and thinking turned off. The other models are the reverse. (Each checked
 * live on 2026-12-22, with Command A for the others.)
 */
function cohereReasons(model: string): boolean {
  return getModel(model)?.capabilities.reasoning ?? /^command-a-(?:reasoning|plus)(?![a-z])/i.test(model);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The rules above for a request a Cohere app wrote for another Cohere model. */
function shapeRequestForModel(body: Record<string, unknown>, ctx: ModelShapingContext): void {
  const reasons = cohereReasons(ctx.dstModel);
  if (typeof body.max_tokens === 'number') body.max_tokens = capMaxTokens(body.max_tokens, ctx.dstModel, ctx.dstProviderId);

  if (Array.isArray(body.messages)) {
    body.messages = body.messages.flatMap((m: unknown) => {
      if (!isRecord(m) || m.role !== 'assistant') return [m];
      const out = { ...m };
      const hasCalls = Array.isArray(out.tool_calls) && out.tool_calls.length > 0;
      if (reasons && typeof out.tool_plan === 'string') {
        const plan = out.tool_plan;
        delete out.tool_plan;
        return plan ? [{ role: 'assistant', content: [{ type: 'text', text: plan }] }, out] : [out];
      } else if (!reasons && Array.isArray(out.content)) {
        const content = out.content.filter((part: unknown) => !(isRecord(part) && part.type === 'thinking'));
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
  if (body.tool_choice === 'NONE') delete body.tools;
  else if (body.tool_choice === 'REQUIRED' && Array.isArray(body.tools) && body.tools.length > 0 && Array.isArray(body.messages)) {
    body.messages = [{ role: 'system', content: forcedToolInstruction({ type: 'any' }) }, ...body.messages];
  }
  delete body.tool_choice;
  if (isRecord(body.thinking)) {
    const { type, token_budget: budget } = body.thinking;
    // Command A Plus: "thinking must be enabled for this model."
    if (type === 'disabled' && /^command-a-plus/i.test(ctx.dstModel)) delete body.thinking;
    // A budget above max_tokens is refused.
    else if (typeof budget === 'number' && typeof body.max_tokens === 'number' && budget >= body.max_tokens) {
      body.thinking = { ...body.thinking, token_budget: Math.max(1, body.max_tokens - 1) };
    }
  }
}

function irImageSourceToUrl(source: IRImageSource): string {
  if (source.kind === 'base64') {
    return `data:${source.mediaType};base64,${source.data}`;
  }
  return source.url;
}

/** Stands in for the text of a tool result that returned only images. */
const TOOL_ATTACHMENTS_NOTE = '[The tool returned images; they follow in the next user message.]';

/** Cohere chat takes documents as text only. */
function documentText(source: IRDocumentSource): string {
  if (source.kind === 'text') return source.text;
  throw binaryDocumentError();
}

function binaryDocumentError(): TranslationError {
  return new TranslationError(
    'UNSUPPORTED_FEATURE',
    'Cohere does not accept PDF or other binary documents; only plain-text documents can be translated.',
  );
}

function flattenIRToolResultContent(content: IRToolResultContent): string {
  if (content.kind === 'text') return content.text;
  return content.blocks
    .map((b) => (b.type === 'text' ? b.text : b.type === 'document' && b.source.kind === 'text' ? b.source.text : ''))
    .filter((s) => s.length > 0)
    .join('\n');
}

// ─── parseResponse ────────────────────────────────────────────────────────

function parseResponse(body: string): IRResponseOrError {
  let parsed: CohereResponse & { message?: string };
  try {
    parsed = JSON.parse(body);
  } catch (err) {
    throw new TranslationError(
      'INVALID_JSON',
      `Cohere response body is not valid JSON: ${(err as Error).message}`,
    );
  }

  // Error responses for cohere are non-streaming { message: "..." } or similar.
  // When the body has no `message.role` but has a top-level `message` string
  // or `data: null`, treat as error.
  if (typeof parsed.message === 'string') {
    return {
      error: {
        type: 'api_error',
        message: parsed.message,
      },
    };
  }
  const msg = parsed.message as CohereResponse['message'] | undefined;
  if (!msg || msg.role !== 'assistant') {
    return {
      error: {
        type: 'api_error',
        message: 'Cohere returned an unexpected response shape',
      },
    };
  }

  const blocks: IRResponseBlock[] = [];

  // tool_plan first, as a thinking block.
  if (typeof msg.tool_plan === 'string' && msg.tool_plan.length > 0) {
    blocks.push({ type: 'thinking', text: msg.tool_plan, toolPlanning: true });
  }

  if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (!part || typeof part !== 'object') continue;
      if (part.type === 'text' && typeof (part as { text?: unknown }).text === 'string') {
        blocks.push({ type: 'text', text: (part as { text: string }).text });
      } else if (part.type === 'thinking' && typeof (part as { thinking?: unknown }).thinking === 'string') {
        blocks.push({ type: 'thinking', text: (part as { thinking: string }).thinking });
      }
    }
  }

  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      if (!tc || tc.type !== 'function' || !tc.function) continue;
      let input: unknown;
      try {
        input = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        input = { _raw: tc.function.arguments };
      }
      blocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input });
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
      outputTokens: tokens?.output_tokens ?? 0,
    },
  };
}

// ─── serializeResponse ───────────────────────────────────────────────────

function serializeResponse(ctx: TranslationContext, ir: IRResponseOrError): string {
  if (isIRError(ir)) {
    return JSON.stringify({ message: ir.error.message });
  }

  const contentParts: CohereAssistantContent = [];
  const toolCalls: CohereToolCall[] = [];
  let toolPlan: string | undefined;

  for (const block of ir.content) {
    if (block.type === 'text') {
      contentParts.push({ type: 'text', text: block.text });
    } else if (block.type === 'thinking') {
      if (block.toolPlanning) {
        toolPlan = (toolPlan ?? '') + block.text;
      } else if (block.text) {
        // Claude can think and leave the text out: nothing to pass on.
        contentParts.push({ type: 'thinking', thinking: block.text });
      }
    } else if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id,
        type: 'function',
        function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
      });
    }
  }

  const out = {
    id: ir.id ?? `msg_${ctx.requestId}`,
    finish_reason: mapIRStopToCohere(ir.stopReason),
    message: {
      role: 'assistant' as const,
      content: contentParts,
      ...(toolPlan ? { tool_plan: toolPlan } : {}),
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    },
    usage: {
      tokens: {
        input_tokens: ir.usage.inputTokens,
        output_tokens: ir.usage.outputTokens,
      },
      billed_units: {
        input_tokens: ir.usage.inputTokens,
        output_tokens: ir.usage.outputTokens,
      },
    },
  };
  return JSON.stringify(out);
}

function mapCohereFinishToIR(finish: CohereFinishReason | undefined): IRStopReason {
  switch (finish) {
    case 'COMPLETE':
      return 'end_turn';
    case 'STOP_SEQUENCE':
      return 'stop_sequence';
    case 'MAX_TOKENS':
      return 'max_tokens';
    case 'TOOL_CALL':
      return 'tool_use';
    case 'ERROR':
      return 'error';
    case 'TIMEOUT':
      return 'other';
    default:
      return 'end_turn';
  }
}

function mapIRStopToCohere(stop: IRStopReason): CohereFinishReason {
  switch (stop) {
    case 'end_turn':
      return 'COMPLETE';
    case 'max_tokens':
      return 'MAX_TOKENS';
    case 'stop_sequence':
      return 'STOP_SEQUENCE';
    case 'tool_use':
      return 'TOOL_CALL';
    case 'error':
      return 'ERROR';
    case 'refusal':
      return 'ERROR';
    case 'other':
      return 'COMPLETE';
  }
}

// ─── createStreamParser ───────────────────────────────────────────────────

function createStreamParser(): IRStreamParser {
  // Cohere emits explicit content-start / content-end and tool-call-start /
  // tool-call-end events, so we don't need to synthesize scaffolding from
  // deltas. We do have to map the indices (cohere's own index namespace) to
  // IR content_block indices.
  //
  // Event names live in the JSON `type` field, not in SSE `event:` lines.

  const state = {
    buffer: '',
    started: false,
    done: false,
    messageId: '',
    // cohere index → IR block index
    textBlocks: new Map<number, number>(),
    toolBlocks: new Map<number, { blockIndex: number; id: string; name: string }>(),
    toolPlanOpen: false,
    toolPlanIndex: null as number | null,
    nextBlockIndex: 0,
  };

  return {
    process(chunk: string): IRStreamEvent[] {
      // Normalize CRLF → LF so the frame separator is uniformly `\n\n`.
      // Defensive — SSE canonical form is CRLF and some providers honor it.
      state.buffer += chunk.replace(/\r/g, '');
      const events: IRStreamEvent[] = [];
      let idx: number;
      while ((idx = state.buffer.indexOf('\n\n')) !== -1) {
        const frame = state.buffer.slice(0, idx);
        state.buffer = state.buffer.slice(idx + 2);
        if (state.done) continue;
        processCohereFrame(frame, state, events);
      }
      return events;
    },
    flush(): IRStreamEvent[] {
      if (state.done) return [];
      state.done = true;
      return [];
    },
  };
}

type CohereParseState = {
  buffer: string;
  started: boolean;
  done: boolean;
  messageId: string;
  textBlocks: Map<number, number>;
  toolBlocks: Map<number, { blockIndex: number; id: string; name: string }>;
  toolPlanOpen: boolean;
  toolPlanIndex: number | null;
  nextBlockIndex: number;
};

interface CohereStreamFrame {
  type?: string;
  id?: string;
  index?: number;
  delta?: {
    message?: {
      role?: string;
      content?: { type?: string; text?: string; thinking?: string };
      tool_plan?: string;
      tool_calls?: {
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      };
    };
    finish_reason?: CohereFinishReason;
    usage?: { tokens?: { input_tokens?: number; output_tokens?: number } };
    error?: string;
  };
}

function processCohereFrame(
  frame: string,
  state: CohereParseState,
  events: IRStreamEvent[],
): void {
  const dataLine = extractCohereDataLine(frame);
  if (dataLine == null) return;

  let data: CohereStreamFrame;
  try {
    data = JSON.parse(dataLine) as CohereStreamFrame;
  } catch {
    return;
  }

  switch (data.type) {
    case 'message-start': {
      if (state.started) return;
      state.started = true;
      state.messageId = data.id ?? '';
      events.push({
        type: 'message_start',
        id: state.messageId,
        usage: {},
      });
      return;
    }
    case 'content-start': {
      if (typeof data.index !== 'number') return;
      const blockIdx = state.nextBlockIndex++;
      state.textBlocks.set(data.index, blockIdx);
      events.push({
        type: 'content_block_start',
        index: blockIdx,
        block: { type: data.delta?.message?.content?.type === 'thinking' ? 'thinking' : 'text' },
      });
      return;
    }
    case 'content-delta': {
      if (typeof data.index !== 'number') return;
      const blockIdx = state.textBlocks.get(data.index);
      if (blockIdx == null) return;
      const { text, thinking } = data.delta?.message?.content ?? {};
      if (typeof text === 'string' && text.length > 0) {
        events.push({ type: 'text_delta', index: blockIdx, text });
      } else if (typeof thinking === 'string' && thinking.length > 0) {
        events.push({ type: 'thinking_delta', index: blockIdx, text: thinking });
      }
      return;
    }
    case 'content-end': {
      if (typeof data.index !== 'number') return;
      const blockIdx = state.textBlocks.get(data.index);
      if (blockIdx == null) return;
      events.push({ type: 'content_block_stop', index: blockIdx });
      state.textBlocks.delete(data.index);
      return;
    }
    case 'tool-plan-delta': {
      const text = data.delta?.message?.tool_plan;
      if (typeof text !== 'string' || text.length === 0) return;
      if (!state.toolPlanOpen) {
        state.toolPlanIndex = state.nextBlockIndex++;
        state.toolPlanOpen = true;
        events.push({
          type: 'content_block_start',
          index: state.toolPlanIndex,
          block: { type: 'thinking', toolPlanning: true },
        });
      }
      events.push({ type: 'thinking_delta', index: state.toolPlanIndex!, text });
      return;
    }
    case 'tool-call-start': {
      // Close any open tool_plan block first.
      if (state.toolPlanOpen && state.toolPlanIndex != null) {
        events.push({ type: 'content_block_stop', index: state.toolPlanIndex });
        state.toolPlanOpen = false;
        state.toolPlanIndex = null;
      }
      if (typeof data.index !== 'number') return;
      const tc = data.delta?.message?.tool_calls;
      if (!tc || !tc.id || !tc.function?.name) return;
      const blockIdx = state.nextBlockIndex++;
      state.toolBlocks.set(data.index, {
        blockIndex: blockIdx,
        id: tc.id,
        name: tc.function.name,
      });
      events.push({
        type: 'content_block_start',
        index: blockIdx,
        block: { type: 'tool_use', id: tc.id, name: tc.function.name },
      });
      return;
    }
    case 'tool-call-delta': {
      if (typeof data.index !== 'number') return;
      const entry = state.toolBlocks.get(data.index);
      if (!entry) return;
      const args = data.delta?.message?.tool_calls?.function?.arguments;
      if (typeof args === 'string' && args.length > 0) {
        events.push({ type: 'tool_input_delta', index: entry.blockIndex, partialJson: args });
      }
      return;
    }
    case 'tool-call-end': {
      if (typeof data.index !== 'number') return;
      const entry = state.toolBlocks.get(data.index);
      if (!entry) return;
      events.push({ type: 'content_block_stop', index: entry.blockIndex });
      state.toolBlocks.delete(data.index);
      return;
    }
    case 'message-end': {
      // Close any lingering tool_plan block.
      if (state.toolPlanOpen && state.toolPlanIndex != null) {
        events.push({ type: 'content_block_stop', index: state.toolPlanIndex });
        state.toolPlanOpen = false;
        state.toolPlanIndex = null;
      }

      // Errors surface here rather than as a dedicated event.
      if (data.delta?.error) {
        events.push({
          type: 'error',
          error: { type: 'api_error', message: data.delta.error },
        });
        state.done = true;
        return;
      }

      const stopReason = mapCohereFinishToIR(data.delta?.finish_reason);
      const tokens = data.delta?.usage?.tokens;
      events.push({
        type: 'message_delta',
        stopReason,
        ...(tokens
          ? {
              usage: {
                inputTokens: tokens.input_tokens ?? 0,
                outputTokens: tokens.output_tokens ?? 0,
              },
            }
          : {}),
      });
      events.push({ type: 'message_stop' });
      state.done = true;
      return;
    }
    default:
      // citation-start, citation-end, debug, etc. — drop.
      return;
  }
}

function extractCohereDataLine(frame: string): string | null {
  const lines = frame.split('\n');
  for (const line of lines) {
    if (line.startsWith('data: ')) return line.slice(6);
    if (line.startsWith('data:')) return line.slice(5).trimStart();
  }
  return null;
}

// ─── createStreamSerializer ───────────────────────────────────────────────

function createStreamSerializer(ctx: TranslationContext): IRStreamSerializer {
  const state = {
    messageId: `msg_${ctx.requestId}`,
    // Cohere numbers text blocks and tool calls each from 0.
    nextContentIndex: 0,
    nextToolIndex: 0,
    // IR block index → { cohereIndex, kind }
    blocks: new Map<number, { cohereIndex: number; kind: 'text' | 'tool_use' | 'thinking' }>(),
    done: false,
    inputTokens: 0,
    outputTokens: 0,
    pendingFinish: 'COMPLETE' as CohereFinishReason,
  };

  function emitFrame(data: object): string {
    return `data: ${JSON.stringify(data)}\n\n`;
  }

  return {
    process(events: IRStreamEvent[]): string {
      let out = '';
      for (const event of events) {
        if (state.done) break;
        out += serializeCohereStreamEvent(event, state, emitFrame);
      }
      return out;
    },
    flush(): string {
      // Cohere has no terminal sentinel beyond message-end.
      state.done = true;
      return '';
    },
  };
}

function serializeCohereStreamEvent(
  event: IRStreamEvent,
  state: {
    messageId: string;
    nextContentIndex: number;
    nextToolIndex: number;
    blocks: Map<number, { cohereIndex: number; kind: 'text' | 'tool_use' | 'thinking' }>;
    done: boolean;
    inputTokens: number;
    outputTokens: number;
    pendingFinish: CohereFinishReason;
  },
  emitFrame: (d: object) => string,
): string {
  switch (event.type) {
    case 'message_start':
      if (event.id) state.messageId = event.id;
      if (typeof event.usage.inputTokens === 'number') state.inputTokens = event.usage.inputTokens;
      if (typeof event.usage.outputTokens === 'number') state.outputTokens = event.usage.outputTokens;
      return emitFrame({
        type: 'message-start',
        id: state.messageId,
        delta: { message: { role: 'assistant' } },
      });
    case 'content_block_start': {
      if (event.block.type === 'text') {
        const cohereIndex = state.nextContentIndex++;
        state.blocks.set(event.index, { cohereIndex, kind: 'text' });
        return emitFrame({
          type: 'content-start',
          index: cohereIndex,
          delta: { message: { content: { type: 'text', text: '' } } },
        });
      }
      if (event.block.type === 'tool_use') {
        const cohereIndex = state.nextToolIndex++;
        state.blocks.set(event.index, { cohereIndex, kind: 'tool_use' });
        return emitFrame({
          type: 'tool-call-start',
          index: cohereIndex,
          delta: {
            message: {
              tool_calls: {
                id: event.block.id,
                type: 'function',
                function: { name: event.block.name, arguments: '' },
              },
            },
          },
        });
      }
      // thinking — handled via tool-plan-delta frames; no start event emitted.
      state.blocks.set(event.index, { cohereIndex: 0, kind: 'thinking' });
      return '';
    }
    case 'text_delta': {
      const entry = state.blocks.get(event.index);
      if (!entry || entry.kind !== 'text') return '';
      return emitFrame({
        type: 'content-delta',
        index: entry.cohereIndex,
        delta: { message: { content: { text: event.text } } },
      });
    }
    case 'tool_input_delta': {
      const entry = state.blocks.get(event.index);
      if (!entry || entry.kind !== 'tool_use') return '';
      return emitFrame({
        type: 'tool-call-delta',
        index: entry.cohereIndex,
        delta: { message: { tool_calls: { function: { arguments: event.partialJson } } } },
      });
    }
    case 'thinking_signature':
      // Cohere's reasoning carries none — drop.
      return '';
    case 'thinking_delta': {
      const entry = state.blocks.get(event.index);
      if (!entry || entry.kind !== 'thinking') return '';
      return emitFrame({
        type: 'tool-plan-delta',
        delta: { message: { tool_plan: event.text } },
      });
    }
    case 'content_block_stop': {
      const entry = state.blocks.get(event.index);
      if (!entry) return '';
      state.blocks.delete(event.index);
      if (entry.kind === 'text') {
        return emitFrame({ type: 'content-end', index: entry.cohereIndex });
      }
      if (entry.kind === 'tool_use') {
        return emitFrame({ type: 'tool-call-end', index: entry.cohereIndex });
      }
      // thinking blocks have no explicit end event in cohere's format.
      return '';
    }
    case 'message_delta':
      if (typeof event.usage?.inputTokens === 'number') state.inputTokens = event.usage.inputTokens;
      if (typeof event.usage?.outputTokens === 'number') state.outputTokens = event.usage.outputTokens;
      if (event.stopReason) state.pendingFinish = mapIRStopToCohere(event.stopReason);
      return '';
    case 'message_stop':
      state.done = true;
      return emitFrame({
        type: 'message-end',
        delta: {
          finish_reason: state.pendingFinish,
          usage: {
            tokens: {
              input_tokens: state.inputTokens,
              output_tokens: state.outputTokens,
            },
          },
        },
      });
    case 'error':
      state.done = true;
      return emitFrame({
        type: 'message-end',
        delta: {
          finish_reason: 'ERROR' as CohereFinishReason,
          error: event.error.message,
        },
      });
  }
}
