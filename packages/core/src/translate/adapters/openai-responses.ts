import type { ModelShapingContext, ResponsesToolName, TranslationContext } from '../types.js';
import { TranslationError } from '../types.js';
import { capMaxTokens } from '../../models.js';
import type { FamilyAdapter, IRStreamParser, IRStreamSerializer } from '../adapter.js';
import type {
  IRContentBlock,
  IRDocumentBlock,
  IRMessage,
  IRRequest,
  IRResponseBlock,
  IRResponseOrError,
  IRStopReason,
  IRStreamEvent,
  IRTool,
  IRToolResultBlock,
  IRToolResultContent,
  IRUsage,
} from '../ir.js';
import { isIRError } from '../ir.js';
import { openaiErrorCode, openaiErrorType } from '../errors.js';
import { cachedPart, irImageSourceToDataUrl, parseImageUrl, parseOpenAIFilePart } from './openai.js';
import { alwaysReasons, isOpenAIReasoningModel, openAIAcceptsImages } from './openai-models.js';

/**
 * OpenAI Responses API adapter (POST /v1/responses): the second dialect of
 * the OpenAI family, next to Chat Completions (openai.ts).
 *
 * Two uses:
 *  - An app that speaks Responses (OpenAI's SDK by default, Codex) and is
 *    routed to a provider that doesn't.
 *  - A request OpenAI serves only here: tools on a model that keeps its
 *    reasoning on, and the `-pro` and `-codex` models (needsResponsesApi).
 *
 * Nothing is stored at OpenAI: requests go out with `store: false`, and a
 * model's reasoning travels encrypted inside the conversation instead.
 * What exists only on OpenAI's servers (stored conversations, file search,
 * ...) is refused by name when the request goes elsewhere.
 */

const CHAT_ENDPOINT = '/v1/responses';

export const openaiResponsesAdapter: FamilyAdapter = {
  family: 'openai',
  dialect: 'openai-responses',
  chatEndpoint: CHAT_ENDPOINT,

  matchesChatEndpoint(url: string): boolean {
    try {
      return new URL(url).pathname.endsWith('/responses');
    } catch {
      return false;
    }
  },

  buildChatUrl(base: string): string {
    return `${base.replace(/\/$/, '')}${CHAT_ENDPOINT}`;
  },

  parseRequest,
  serializeRequest,
  // Responses has no stop parameter at all: Byoky ends the reply itself.
  acceptedStopSequences: () => [],
  requestContext,
  shapeRequestForModel,
  parseResponse,
  serializeResponse,
  createStreamParser,
  createStreamSerializer,
};

// ─── Reasoning that travels with the conversation ─────────────────────────

/*
 * Each provider's reasoning is opaque to the others, so it carries whose it
 * is. In the IR, Claude's signature is as Anthropic wrote it and OpenAI's
 * encrypted reasoning has the first prefix; in an `encrypted_content` that
 * goes to a Responses app, OpenAI's is as OpenAI wrote it and Claude's has
 * the second. Each side drops what isn't its own.
 */
const OPENAI_REASONING = 'byoky:openai:';
const CLAUDE_REASONING = 'byoky:anthropic:';

/** Whether a thinking signature is another provider's, in Byoky's wrapping. */
export function isForeignReasoning(signature: string): boolean {
  return signature.startsWith(OPENAI_REASONING);
}

function signatureFromEncrypted(encrypted: string): string {
  return encrypted.startsWith(CLAUDE_REASONING) ? encrypted.slice(CLAUDE_REASONING.length) : OPENAI_REASONING + encrypted;
}

function encryptedFromSignature(signature: string): string {
  return isForeignReasoning(signature) ? signature.slice(OPENAI_REASONING.length) : CLAUDE_REASONING + signature;
}

// ─── Small helpers ────────────────────────────────────────────────────────

type Json = Record<string, unknown>;

const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const records = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);

function parseBody(body: string, what: string): Json {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (err) {
    throw new TranslationError('INVALID_JSON', `OpenAI ${what} body is not valid JSON: ${(err as Error).message}`);
  }
  if (!isRecord(parsed)) throw new TranslationError('INVALID_JSON', `OpenAI ${what} body is not a JSON object.`);
  return parsed;
}

/** A short, stable stand-in for a string that is too long (FNV-1a). */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

const parseArguments = (args: unknown): unknown => {
  if (typeof args !== 'string') return args ?? {};
  try {
    return args ? JSON.parse(args) : {};
  } catch {
    return { _raw: args };
  }
};

function unsupported(what: string, advice: string): TranslationError {
  return new TranslationError('UNSUPPORTED_FEATURE', `This app uses ${what}, which exists only at OpenAI, so its request can't go to another provider. ${advice}`);
}

// ─── Tools ────────────────────────────────────────────────────────────────

/*
 * Responses knows more kinds of tools than a function with a name: tools
 * grouped in namespaces, free-form ("custom") tools that take text instead
 * of JSON, and a tool search the app runs itself. Codex uses all of them.
 * Other providers get plain functions with one flat name each, and the
 * model's calls are turned back into the kind the app declared.
 */

/** The namespace OpenAI treats as none. */
const DEFAULT_NAMESPACE = 'functions';
/** The strictest limit on a function name (OpenAI, Gemini). */
const MAX_TOOL_NAME = 64;

function flatToolName(namespace: string | undefined, name: string): string {
  const full = namespace && namespace !== DEFAULT_NAMESPACE ? `${namespace.replace(/_+$/, '')}__${name}` : name;
  const flat = full.replace(/[^a-zA-Z0-9_-]/g, '_') || 'tool';
  return flat.length <= MAX_TOOL_NAME ? flat : `${flat.slice(0, MAX_TOOL_NAME - 9)}_${shortHash(full)}`;
}

interface DeclaredTools {
  tools: IRTool[];
  /** The app's own name and kind for each tool, by flat name. */
  names: Map<string, ResponsesToolName>;
  /** The flat name of a tool as the conversation names it. */
  flat(namespace: unknown, name: string): string;
  /** The optional tools left out, in words. */
  leftOut: Set<string>;
}

const toolKey = (namespace: unknown, name: string) => `${str(namespace) === DEFAULT_NAMESPACE ? '' : str(namespace)}\0${name}`;

const ANY_OBJECT = { type: 'object', properties: {} };

/**
 * `encrypted: true` on a string parameter asks OpenAI to encrypt it for the
 * app's sub-agents. Other providers don't know the keyword, and answer in
 * plain text.
 */
function withoutEncryption(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutEncryption);
  if (!isRecord(schema)) return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, value]) => !(key === 'encrypted' && typeof value === 'boolean'))
      .map(([key, value]) => [key, withoutEncryption(value)]),
  );
}

/** A free-form tool as a function of one string. */
function customToolParameters(tool: Json): unknown {
  const format = isRecord(tool.format) && tool.format.type === 'grammar' ? tool.format : undefined;
  const grammar = format && str(format.definition)
    ? ` It must follow this ${str(format.syntax) || 'formal'} grammar:\n${str(format.definition).trim()}`
    : '';
  return {
    type: 'object',
    properties: { input: { type: 'string', description: `The tool's whole input, as plain text.${grammar}` } },
    required: ['input'],
    additionalProperties: false,
  };
}

const MAX_USER_LENGTH = 64;

/**
 * Built-in tools a request can do without: they hold nothing of the app's,
 * unlike a file store or an MCP server, and Codex offers web search with
 * every request. They are left out, and the model is told, so that it says
 * so rather than answers from memory as if it had looked.
 */
const OPTIONAL_TOOLS: Record<string, string> = {
  web_search: 'web search',
  web_search_preview: 'web search',
  image_generation: 'image generation',
};

/** What a request's built-in tool is called, for the refusal. */
const BUILT_IN_TOOLS: Record<string, string> = {
  file_search: 'OpenAI\'s file search tool (file_search)',
  code_interpreter: 'OpenAI\'s code interpreter (code_interpreter)',
  mcp: 'a remote MCP server that OpenAI connects to (mcp)',
  computer: 'OpenAI\'s computer use tool (computer)',
  computer_use_preview: 'OpenAI\'s computer use tool (computer_use_preview)',
};

/**
 * Every tool the request declares: in `tools`, in the conversation
 * (`additional_tools`) and found by an earlier tool search.
 */
function declaredTools(request: Json): DeclaredTools {
  const tools: IRTool[] = [];
  const names = new Map<string, ResponsesToolName>();
  const byKey = new Map<string, string>();
  const leftOut = new Set<string>();

  const add = (tool: Json, namespace: string | undefined, name: string, entry: ResponsesToolName, parameters: unknown) => {
    const key = toolKey(namespace, name);
    // Declared again (a later tool search finds the same one): the last counts.
    const known = byKey.get(key);
    let flat = known ?? flatToolName(namespace, name);
    for (let n = 2; !known && names.has(flat); n++) flat = `${flatToolName(namespace, name).slice(0, MAX_TOOL_NAME - 4)}_${n}`;
    byKey.set(key, flat);
    names.set(flat, entry);
    const description = str(tool.description);
    const declared: IRTool = {
      name: flat,
      ...(description ? { description } : {}),
      parameters,
      ...(typeof tool.strict === 'boolean' ? { strict: tool.strict } : {}),
    };
    const at = tools.findIndex((t) => t.name === flat);
    if (at >= 0) tools[at] = declared;
    else tools.push(declared);
  };

  const walk = (list: unknown, namespace?: string) => {
    for (const tool of records(list)) {
      const name = str(tool.name);
      const where = namespace && namespace !== DEFAULT_NAMESPACE ? { namespace } : {};
      switch (tool.type) {
        case 'function':
          if (name) add(tool, namespace, name, { name, ...where }, withoutEncryption(tool.parameters ?? ANY_OBJECT));
          break;
        case 'custom':
          if (name) add(tool, namespace, name, { name, ...where, kind: 'custom' }, customToolParameters(tool));
          break;
        case 'namespace':
          walk(tool.tools, name || namespace);
          break;
        case 'tool_search':
          // The app searches its own tools and declares what it found.
          if (tool.execution === 'client') {
            add(tool, undefined, 'tool_search', { name: 'tool_search', kind: 'tool_search' }, withoutEncryption(tool.parameters ?? ANY_OBJECT));
            break;
          }
          throw unsupported('OpenAI\'s tool search (tool_search)', 'Send the tools themselves instead.');
        default:
          if (OPTIONAL_TOOLS[str(tool.type)]) {
            leftOut.add(OPTIONAL_TOOLS[str(tool.type)]);
            break;
          }
          throw unsupported(
            BUILT_IN_TOOLS[str(tool.type)] ?? `the built-in tool ${str(tool.type) || '(unnamed)'}`,
            'Turn that tool off in the app, or move the app to a group that uses OpenAI.',
          );
      }
    }
  };

  walk(request.tools);
  for (const item of records(request.input)) {
    if (item.type === 'additional_tools' || item.type === 'tool_search_output') walk(item.tools);
  }
  return {
    tools,
    names,
    leftOut,
    flat: (namespace, name) => byKey.get(toolKey(namespace, name)) ?? flatToolName(str(namespace) || undefined, name),
  };
}

/** The names the reply needs to turn a call back into the app's own kind. */
function requestContext(body: string): Partial<TranslationContext> {
  const { names } = declaredTools(parseBody(body, 'request'));
  const renamed = [...names].filter(([flat, tool]) => tool.kind || tool.namespace || tool.name !== flat);
  return renamed.length > 0 ? { responsesTools: Object.fromEntries(renamed) } : {};
}

// ─── parseRequest ─────────────────────────────────────────────────────────

function refuseServerState(request: Json): void {
  const full = 'Send the full conversation in input instead.';
  if (request.previous_response_id != null) throw unsupported('a stored response (previous_response_id)', full);
  if (request.conversation != null) throw unsupported('a stored conversation (conversation)', full);
  if (request.background === true) throw unsupported('background mode (background)', 'Leave it out, and stream the reply if it takes long.');
  if (request.prompt != null) throw unsupported('a stored prompt (prompt)', 'Send its text in instructions instead.');
}

function parseRequest(body: string): IRRequest {
  const request = parseBody(body, 'request');
  refuseServerState(request);
  const declared = declaredTools(request);

  const ir: IRRequest = { model: typeof request.model === 'string' ? request.model : undefined, system: [], messages: [] };
  if (str(request.instructions)) ir.system.push({ text: str(request.instructions) });
  parseInput(request.input, ir, declared);
  if (declared.leftOut.size > 0) {
    ir.system.push({ text: `Not available in this conversation: ${[...declared.leftOut].join(' and ')}. If the task needs it, say so.` });
  }

  if (typeof request.max_output_tokens === 'number') ir.maxTokens = request.max_output_tokens;
  if (typeof request.temperature === 'number') ir.temperature = request.temperature;
  if (typeof request.top_p === 'number') ir.topP = request.top_p;
  if (typeof request.stream === 'boolean') ir.stream = request.stream;
  if (typeof request.parallel_tool_calls === 'boolean') ir.parallelToolCalls = request.parallel_tool_calls;
  const user = str(request.safety_identifier) || str(request.user);
  if (user) ir.userId = user;

  const format = isRecord(request.text) ? request.text.format : undefined;
  if (isRecord(format)) {
    if (format.type === 'json_object') ir.responseFormat = { type: 'json' };
    else if (format.type === 'json_schema') ir.responseFormat = { type: 'json_schema', schema: format.schema ?? {} };
  }

  if (declared.tools.length > 0) ir.tools = declared.tools;
  parseToolChoice(request.tool_choice, ir, declared);
  return ir;
}

function parseToolChoice(choice: unknown, ir: IRRequest, declared: DeclaredTools): void {
  if (choice === 'auto' || choice === 'none') ir.toolChoice = { type: choice };
  else if (choice === 'required') ir.toolChoice = { type: 'any' };
  else if (isRecord(choice)) {
    if (OPTIONAL_TOOLS[str(choice.type)]) {
      throw unsupported(`a forced ${OPTIONAL_TOOLS[str(choice.type)]} (tool_choice ${str(choice.type)})`, 'Move the app to a group that uses OpenAI.');
    }
    if ((choice.type === 'function' || choice.type === 'custom') && str(choice.name)) {
      ir.toolChoice = { type: 'tool', name: declared.flat(choice.namespace, str(choice.name)) };
    } else if (choice.type === 'allowed_tools') {
      const allowed = new Set(records(choice.tools).map((t) => declared.flat(t.namespace, str(t.name))));
      ir.tools = ir.tools?.filter((t) => allowed.has(t.name));
      ir.toolChoice = { type: choice.mode === 'required' ? 'any' : 'auto' };
    }
  }
}

/** Calls of OpenAI's own tools in the history: the answer that used them is there too. */
const PAST_SERVER_CALLS: ReadonlySet<string> = new Set([
  'web_search_call', 'file_search_call', 'code_interpreter_call', 'image_generation_call', 'mcp_list_tools', 'mcp_call',
]);

function parseInput(input: unknown, ir: IRRequest, declared: DeclaredTools): void {
  if (typeof input === 'string') {
    if (input) ir.messages.push({ role: 'user', content: [{ type: 'text', text: input }] });
    return;
  }
  // The IR has one turn per side; the items of a turn come one by one here.
  const push = (role: IRMessage['role'], blocks: IRContentBlock[]) => {
    if (blocks.length === 0) return;
    const last = ir.messages[ir.messages.length - 1];
    if (last?.role === role) last.content.push(...blocks);
    else ir.messages.push({ role, content: blocks });
  };
  // Results come first in a turn, right after the calls they answer, also
  // when the user said something while the tool ran.
  const pushResult = (block: IRToolResultBlock) => {
    const last = ir.messages[ir.messages.length - 1];
    if (last?.role !== 'user') return push('user', [block]);
    const after = last.content.reduce((at, b, i) => (b.type === 'tool_result' ? i + 1 : at), 0);
    last.content.splice(after, 0, block);
  };

  for (const item of records(input)) {
    switch (item.type ?? 'message') {
      case 'message': {
        if (item.role === 'system' || item.role === 'developer') {
          const text = parseContent(item.content).map((b) => (b.type === 'text' ? b.text : '')).filter(Boolean).join('\n');
          if (text) ir.system.push({ text });
        } else {
          push(item.role === 'assistant' ? 'assistant' : 'user', parseContent(item.content));
        }
        break;
      }
      case 'function_call':
        push('assistant', [{
          type: 'tool_use', id: str(item.call_id), name: declared.flat(item.namespace, str(item.name)), input: parseArguments(item.arguments),
        }]);
        break;
      case 'custom_tool_call':
        push('assistant', [{
          type: 'tool_use', id: str(item.call_id), name: declared.flat(item.namespace, str(item.name)), input: { input: str(item.input) },
        }]);
        break;
      case 'tool_search_call':
        push('assistant', [{
          type: 'tool_use', id: str(item.call_id), name: declared.flat(undefined, 'tool_search'), input: parseArguments(item.arguments),
        }]);
        break;
      case 'function_call_output':
      case 'custom_tool_call_output':
        pushResult({ type: 'tool_result', toolUseId: str(item.call_id), content: parseToolOutput(item.output) });
        break;
      case 'tool_search_output': {
        const found = declaredTools({ tools: item.tools }).tools.map((t) => t.name);
        pushResult({
          type: 'tool_result',
          toolUseId: str(item.call_id),
          content: { kind: 'text', text: found.length > 0 ? `Found and now available: ${found.join(', ')}` : 'No tools found.' },
        });
        break;
      }
      case 'reasoning': {
        const encrypted = str(item.encrypted_content);
        if (!encrypted) break;
        const text = records(item.summary).map((p) => str(p.text)).join('');
        push('assistant', [{ type: 'thinking', text, signature: signatureFromEncrypted(encrypted) }]);
        break;
      }
      // One of Codex's agents to another.
      case 'agent_message':
        push('user', [{ type: 'text', text: `Message from ${str(item.author) || 'another agent'}:\n${agentMessageText(item)}` }]);
        break;
      case 'additional_tools':
        break;
      case 'item_reference':
        throw unsupported('a stored item (item_reference)', 'Send the item itself instead.');
      default:
        if (PAST_SERVER_CALLS.has(str(item.type))) break;
        throw unsupported(`a conversation item only OpenAI can read (${str(item.type)})`, 'Start a new conversation, or move the app to a group that uses OpenAI.');
    }
  }
}

/** Encrypted by OpenAI. A message another provider's model wrote is plain text in the same field. */
const OPENAI_CIPHERTEXT = /^gAAAA[\w-]{20,}={0,2}$/;

function agentMessageText(item: Json): string {
  return records(item.content)
    .map((part) => {
      const text = str(part.text) || str(part.encrypted_content);
      if (part.type === 'encrypted_content' && OPENAI_CIPHERTEXT.test(text)) {
        throw unsupported('a message between agents that OpenAI encrypted (agent_message)', 'Start a new conversation, or move the app to a group that uses OpenAI.');
      }
      return text;
    })
    .join('\n');
}

function parseContent(content: unknown): IRContentBlock[] {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  const out: IRContentBlock[] = [];
  for (const part of records(content)) {
    switch (part.type) {
      case 'input_text':
      case 'output_text':
      case 'text':
        if (str(part.text)) out.push({ type: 'text', text: str(part.text) });
        break;
      case 'refusal':
        if (str(part.refusal)) out.push({ type: 'text', text: str(part.refusal) });
        break;
      case 'input_image': {
        const source = parseImageUrl(str(part.image_url));
        if (!source) {
          throw new TranslationError(
            'UNSUPPORTED_FEATURE',
            'An input_image that is neither an http(s) URL nor base64 data (such as a file_id) can\'t be routed to another provider; send the image inline.',
          );
        }
        out.push({ type: 'image', source });
        break;
      }
      case 'input_file': {
        const doc = parseFile(part);
        if (doc) out.push(doc);
        break;
      }
      default:
        throw new TranslationError('UNSUPPORTED_FEATURE', `A content part of type ${str(part.type) || '(none)'} can't be routed to another provider.`);
    }
  }
  return out;
}

function parseFile(part: Json): IRDocumentBlock | null {
  const url = str(part.file_url);
  if (url && !str(part.file_data)) {
    return { type: 'document', source: { kind: 'url', url }, ...(str(part.filename) ? { title: str(part.filename) } : {}) };
  }
  return parseOpenAIFilePart(part);
}

function parseToolOutput(output: unknown): IRToolResultContent {
  if (Array.isArray(output)) return { kind: 'blocks', blocks: parseContent(output) };
  return { kind: 'text', text: typeof output === 'string' ? output : JSON.stringify(output ?? '') };
}

// ─── serializeRequest ─────────────────────────────────────────────────────

/** OpenAI: "Expected a value >= 16" for max_output_tokens. */
const MIN_OUTPUT_TOKENS = 16;

/** OpenAI takes ids of up to 64 characters; other providers' can be longer. */
const callId = (id: string) => (id.length <= 64 ? id : `${id.slice(0, 55)}_${shortHash(id)}`);

function serializeRequest(ctx: TranslationContext, ir: IRRequest): string {
  if (typeof ir.n === 'number' && ir.n > 1) {
    throw new TranslationError(
      'UNSUPPORTED_FEATURE',
      `OpenAI serves this request to ${ctx.dstModel} only on its Responses API, which writes one reply per request (n > 1 isn't possible there).`,
    );
  }
  const reasons = isOpenAIReasoningModel(ctx.dstModel);
  const acceptsImages = openAIAcceptsImages(ctx.dstModel, ctx.dstProviderId);
  const instructions = ir.system.map((p) => p.text).filter(Boolean).join('\n\n');
  const shared = ir.openai ?? {};

  const out: Json = {
    model: ctx.dstModel,
    input: ir.messages.flatMap((m) => (m.role === 'user' ? userItems(m, ctx.dstModel, acceptsImages) : assistantItems(m))),
    // Never kept at OpenAI; the reasoning comes back encrypted instead.
    store: false,
  };
  if (instructions) out.instructions = instructions;
  if (reasons) out.include = ['reasoning.encrypted_content'];
  if (typeof ir.maxTokens === 'number') {
    out.max_output_tokens = Math.max(MIN_OUTPUT_TOKENS, capMaxTokens(ir.maxTokens, ctx.dstModel, ctx.dstProviderId));
  }
  const effort = shared.reasoningEffort;
  if (reasons && effort && !(effort === 'none' && alwaysReasons(ctx.dstModel, ctx.dstProviderId))) out.reasoning = { effort };
  if (!reasons) {
    if (typeof ir.temperature === 'number') out.temperature = ir.temperature;
    if (typeof ir.topP === 'number') out.top_p = ir.topP;
  }
  if (typeof ir.stream === 'boolean') out.stream = ir.stream;
  // Longer is a 400 here (not on Chat Completions), and Claude Code's is.
  // Left out, not cut: two users could end up with the same one.
  if (ir.userId && ir.userId.length <= MAX_USER_LENGTH) out.user = ir.userId;
  if (shared.serviceTier) out.service_tier = shared.serviceTier;
  if (shared.promptCacheKey) out.prompt_cache_key = shared.promptCacheKey;

  const text: Json = {};
  if (shared.verbosity) text.verbosity = shared.verbosity;
  if (ir.responseFormat?.type === 'json') {
    text.format = { type: 'json_object' };
  } else if (ir.responseFormat?.type === 'json_schema') {
    const { schema, name, strict } = ir.responseFormat;
    // Without `strict` this API takes strict schemas only, the others any.
    text.format = { type: 'json_schema', name: name ?? 'response', schema, strict: strict ?? false };
  }
  if (Object.keys(text).length > 0) out.text = text;

  if (ir.tools && ir.tools.length > 0) {
    out.tools = ir.tools.map((t) => ({
      type: 'function',
      name: t.name,
      ...(t.description ? { description: t.description } : {}),
      parameters: t.parameters ?? ANY_OBJECT,
      // Strict unless told otherwise here, which would rewrite the schema.
      strict: t.strict ?? false,
    }));
    if (typeof ir.parallelToolCalls === 'boolean') out.parallel_tool_calls = ir.parallelToolCalls;
  }
  if (ir.toolChoice) {
    const choice = ir.toolChoice;
    out.tool_choice = choice.type === 'tool' ? { type: 'function', name: choice.name } : choice.type === 'any' ? 'required' : choice.type;
  }
  return JSON.stringify(out);
}

function userItems(msg: IRMessage, model: string, acceptsImages: boolean): Json[] {
  const results: Json[] = [];
  const parts: Json[] = [];
  for (const block of msg.content) {
    if (block.type === 'text') parts.push({ type: 'input_text', text: block.text });
    else if (block.type === 'image') parts.push({ type: 'input_image', image_url: irImageSourceToDataUrl(block.source) });
    else if (block.type === 'document') parts.push(documentPart(block));
    else if (block.type === 'tool_result') {
      results.push({ type: 'function_call_output', call_id: callId(block.toolUseId), output: toolOutput(block.content, model, acceptsImages) });
    }
  }
  if (parts.length > 0) results.push({ role: 'user', content: parts });
  return results;
}

function documentPart(doc: IRDocumentBlock): Json {
  const { source } = doc;
  if (source.kind === 'text') return { type: 'input_text', text: source.text };
  if (source.kind === 'url') return { type: 'input_file', file_url: source.url };
  if (source.mediaType.startsWith('audio/')) {
    throw new TranslationError('UNSUPPORTED_FEATURE', 'OpenAI\'s Responses API takes no audio input, and it is the only one that serves this request.');
  }
  return {
    type: 'input_file',
    filename: doc.title ?? (source.mediaType === 'application/pdf' ? 'document.pdf' : 'document'),
    file_data: `data:${source.mediaType};base64,${source.data}`,
  };
}

/** Text alone stays a string. What the model can't take is named, as in Chat Completions. */
function toolOutput(content: IRToolResultContent, model: string, acceptsImages: boolean): string | Json[] {
  if (content.kind === 'text') return content.text;
  const parts = content.blocks.flatMap((block): Json[] => {
    if (block.type === 'text') return [{ type: 'input_text', text: block.text }];
    if (block.type === 'image') {
      return acceptsImages
        ? [{ type: 'input_image', image_url: irImageSourceToDataUrl(block.source) }]
        : [{ type: 'input_text', text: `[image omitted: ${model} does not accept images]` }];
    }
    if (block.type !== 'document') return [];
    if (block.source.kind !== 'text' && !acceptsImages) return [{ type: 'input_text', text: `[document omitted: ${model} does not accept files]` }];
    return [documentPart(block)];
  });
  return parts.every((p) => p.type === 'input_text') ? parts.map((p) => p.text).join('\n') : parts;
}

function assistantItems(msg: IRMessage): Json[] {
  const out: Json[] = [];
  for (const block of msg.content) {
    if (block.type === 'text') {
      if (block.text) out.push({ role: 'assistant', content: block.text });
    } else if (block.type === 'tool_use') {
      out.push({ type: 'function_call', call_id: callId(block.id), name: block.name, arguments: JSON.stringify(block.input ?? {}) });
    } else if (block.type === 'thinking' && block.signature && isForeignReasoning(block.signature)) {
      out.push({ type: 'reasoning', summary: [], encrypted_content: encryptedFromSignature(block.signature) });
    }
  }
  return out;
}

/**
 * Fit a Responses request written for another OpenAI model to
 * `ctx.dstModel`, in place (a group pins the model; nothing is translated).
 */
function shapeRequestForModel(body: Json, ctx: ModelShapingContext): void {
  if (typeof body.max_output_tokens === 'number') {
    body.max_output_tokens = capMaxTokens(body.max_output_tokens, ctx.dstModel, ctx.dstProviderId);
  }
  // "'reasoning.effort' is not supported with this model" (gpt-4.1-mini).
  if (!isOpenAIReasoningModel(ctx.dstModel)) {
    delete body.reasoning;
    return;
  }
  const reasoning = isRecord(body.reasoning) ? body.reasoning : undefined;
  if (reasoning?.effort === 'none' && alwaysReasons(ctx.dstModel, ctx.dstProviderId)) delete reasoning.effort;
  if (reasoning?.effort !== 'none') {
    delete body.temperature;
    delete body.top_p;
    delete body.top_logprobs;
  }
}

// ─── parseResponse ────────────────────────────────────────────────────────

function parseUsage(usage: unknown): IRUsage {
  const u = isRecord(usage) ? usage : {};
  return {
    inputTokens: typeof u.input_tokens === 'number' ? u.input_tokens : 0,
    outputTokens: typeof u.output_tokens === 'number' ? u.output_tokens : 0,
    ...cachedPart(isRecord(u.input_tokens_details) ? u.input_tokens_details.cached_tokens : undefined),
  };
}

function parseError(error: Json, status?: unknown): { error: { type: string; message: string; code?: string; status?: number } } {
  return {
    error: {
      type: str(error.type) || 'api_error',
      message: str(error.message) || 'OpenAI API error',
      ...(error.code != null && error.code !== '' ? { code: String(error.code) } : {}),
      ...(typeof status === 'number' ? { status } : {}),
    },
  };
}

function stopReasonOf(response: Json, called: boolean, refused: boolean): IRStopReason {
  if (response.status === 'incomplete') {
    const reason = isRecord(response.incomplete_details) ? response.incomplete_details.reason : undefined;
    return reason === 'content_filter' ? 'refusal' : 'max_tokens';
  }
  if (refused) return 'refusal';
  return called ? 'tool_use' : 'end_turn';
}

function parseResponse(body: string): IRResponseOrError {
  const response = parseBody(body, 'response');
  if (isRecord(response.error)) return parseError(response.error, response.status);
  if (typeof response.error === 'string') return parseError({ message: response.error });
  if (!Array.isArray(response.output) && response.message != null) return parseError({ message: str(response.message) || JSON.stringify(response.message) });

  const content: IRResponseBlock[] = [];
  let called = false;
  let refused = false;
  for (const item of records(response.output)) {
    if (item.type === 'message') {
      for (const part of records(item.content)) {
        if (part.type === 'refusal') refused = true;
        const text = part.type === 'refusal' ? str(part.refusal) : str(part.text);
        if (text) content.push({ type: 'text', text });
      }
    } else if (item.type === 'function_call') {
      called = true;
      content.push({ type: 'tool_use', id: str(item.call_id), name: str(item.name), input: parseArguments(item.arguments) });
    } else if (item.type === 'reasoning') {
      const text = records(item.summary).map((p) => str(p.text)).join('\n\n');
      const encrypted = str(item.encrypted_content);
      if (text || encrypted) content.push({ type: 'thinking', text, ...(encrypted ? { signature: signatureFromEncrypted(encrypted) } : {}) });
    }
  }
  return {
    id: str(response.id) || undefined,
    model: str(response.model) || undefined,
    content,
    stopReason: stopReasonOf(response, called, refused),
    stopSequence: null,
    usage: parseUsage(response.usage),
  };
}

// ─── The reply an app reads ───────────────────────────────────────────────

/** The output item for a block of the reply, whole. */
function outputItem(ctx: TranslationContext, block: IRResponseBlock, index: number): Json {
  const suffix = `${ctx.requestId}_${index}`;
  if (block.type === 'text') {
    return {
      id: `msg_${suffix}`, type: 'message', status: 'completed', role: 'assistant',
      content: [{ type: 'output_text', text: block.text, annotations: [], logprobs: [] }],
    };
  }
  if (block.type === 'thinking') {
    return {
      id: `rs_${suffix}`, type: 'reasoning',
      summary: block.text ? [{ type: 'summary_text', text: block.text }] : [],
      encrypted_content: block.signature ? encryptedFromSignature(block.signature) : null,
    };
  }
  const tool = ctx.responsesTools && Object.prototype.hasOwnProperty.call(ctx.responsesTools, block.name)
    ? ctx.responsesTools[block.name]
    : undefined;
  const named = { name: tool?.name ?? block.name, ...(tool?.namespace ? { namespace: tool.namespace } : {}) };
  if (tool?.kind === 'custom') {
    return { id: `ctc_${suffix}`, type: 'custom_tool_call', status: 'completed', call_id: block.id, ...named, input: customToolInput(block.input) };
  }
  if (tool?.kind === 'tool_search') {
    return { id: `tsc_${suffix}`, type: 'tool_search_call', status: 'completed', call_id: block.id, execution: 'client', arguments: block.input ?? {} };
  }
  return { id: `fc_${suffix}`, type: 'function_call', status: 'completed', call_id: block.id, ...named, arguments: JSON.stringify(block.input ?? {}) };
}

/** The text a model gave a free-form tool, through the one-string function it was shown as. */
function customToolInput(input: unknown): string {
  if (typeof input === 'string') return input;
  if (isRecord(input)) {
    if (typeof input.input === 'string') return input.input;
    if (typeof input._raw === 'string') return input._raw;
  }
  return JSON.stringify(input ?? {});
}

function responseObject(ctx: TranslationContext, id: string, model: string, createdAt: number, more: Json): Json {
  return {
    id, object: 'response', created_at: createdAt, status: 'in_progress', background: false,
    error: null, incomplete_details: null, instructions: null, max_output_tokens: null,
    model, output: [], parallel_tool_calls: true, previous_response_id: null,
    reasoning: { effort: null, summary: null }, store: false, temperature: null,
    text: { format: { type: 'text' } }, tool_choice: 'auto', tools: [], top_p: null,
    truncation: 'disabled', usage: null, user: null, metadata: {},
    ...more,
  };
}

function usageObject(usage: IRUsage): Json {
  return {
    input_tokens: usage.inputTokens,
    input_tokens_details: { cached_tokens: usage.cacheReadTokens ?? 0 },
    output_tokens: usage.outputTokens,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: usage.inputTokens + usage.outputTokens,
  };
}

/** `status` and `incomplete_details` for why the reply ended. */
function endOf(stop: IRStopReason): { status: 'completed' | 'incomplete'; incomplete_details: Json | null } {
  if (stop === 'max_tokens') return { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } };
  if (stop === 'refusal') return { status: 'incomplete', incomplete_details: { reason: 'content_filter' } };
  return { status: 'completed', incomplete_details: null };
}

const now = () => Math.floor(Date.now() / 1000);

function serializeResponse(ctx: TranslationContext, ir: IRResponseOrError): string {
  if (isIRError(ir)) {
    return JSON.stringify({
      error: { message: ir.error.message, type: openaiErrorType(ir.error), param: null, code: openaiErrorCode(ir.error) },
    });
  }
  return JSON.stringify(responseObject(ctx, `resp_${ctx.requestId}`, ctx.srcModel ?? ir.model ?? ctx.dstModel, now(), {
    ...endOf(ir.stopReason),
    output: ir.content.map((block, i) => outputItem(ctx, block, i)),
    usage: usageObject(ir.usage),
  }));
}

// ─── createStreamParser (Responses SSE → IR events) ───────────────────────

function createStreamParser(): IRStreamParser {
  let buffer = '';
  let started = false;
  let done = false;
  let called = false;
  let refused = false;
  let nextIndex = 0;
  /** The open block of an output item: one per text part, call or reasoning. */
  const open = new Map<string, { index: number; wrote: boolean }>();

  const itemKey = (data: Json) => `${data.output_index ?? str(data.item_id)}`;
  const textKey = (data: Json) => `${itemKey(data)}/${data.content_index ?? 0}`;

  function start(key: string, block: Extract<IRStreamEvent, { type: 'content_block_start' }>['block'], out: IRStreamEvent[]) {
    let entry = open.get(key);
    if (!entry) {
      entry = { index: nextIndex++, wrote: false };
      open.set(key, entry);
      out.push({ type: 'content_block_start', index: entry.index, block });
    }
    return entry;
  }

  function stop(key: string, out: IRStreamEvent[]) {
    const entry = open.get(key);
    if (!entry) return;
    open.delete(key);
    out.push({ type: 'content_block_stop', index: entry.index });
  }

  function ensureStarted(response: unknown, out: IRStreamEvent[]) {
    if (started) return;
    started = true;
    const r = isRecord(response) ? response : {};
    out.push({ type: 'message_start', id: str(r.id), model: str(r.model) || undefined, usage: {} });
  }

  function onEvent(data: Json, out: IRStreamEvent[]) {
    const item = isRecord(data.item) ? data.item : {};
    switch (data.type) {
      case 'response.created':
      case 'response.in_progress':
        ensureStarted(data.response, out);
        return;
      case 'response.output_item.added':
        ensureStarted(undefined, out);
        if (item.type === 'function_call') {
          called = true;
          start(itemKey(data), { type: 'tool_use', id: str(item.call_id), name: str(item.name) }, out);
        }
        return;
      case 'response.output_text.delta':
      case 'response.refusal.delta': {
        if (data.type === 'response.refusal.delta') refused = true;
        const text = str(data.delta);
        if (text) out.push({ type: 'text_delta', index: start(textKey(data), { type: 'text' }, out).index, text });
        return;
      }
      case 'response.function_call_arguments.delta': {
        const entry = open.get(itemKey(data));
        const partialJson = str(data.delta);
        if (!entry || !partialJson) return;
        entry.wrote = true;
        out.push({ type: 'tool_input_delta', index: entry.index, partialJson });
        return;
      }
      case 'response.reasoning_summary_text.delta': {
        const text = str(data.delta);
        if (!text) return;
        const entry = start(itemKey(data), { type: 'thinking' }, out);
        out.push({ type: 'thinking_delta', index: entry.index, text });
        entry.wrote = true;
        return;
      }
      case 'response.reasoning_summary_part.added': {
        // Between two parts of the summary.
        const entry = open.get(itemKey(data));
        if (entry?.wrote) out.push({ type: 'thinking_delta', index: entry.index, text: '\n\n' });
        return;
      }
      case 'response.content_part.done':
        stop(textKey(data), out);
        return;
      case 'response.output_item.done': {
        const key = itemKey(data);
        if (item.type === 'function_call') {
          const entry = start(key, { type: 'tool_use', id: str(item.call_id), name: str(item.name) }, out);
          called = true;
          if (!entry.wrote && str(item.arguments)) out.push({ type: 'tool_input_delta', index: entry.index, partialJson: str(item.arguments) });
        } else if (item.type === 'reasoning' && str(item.encrypted_content)) {
          const { index } = start(key, { type: 'thinking' }, out);
          out.push({ type: 'thinking_signature', index, signature: signatureFromEncrypted(str(item.encrypted_content)) });
        }
        for (const other of [...open.keys()]) if (other === key || other.startsWith(`${key}/`)) stop(other, out);
        return;
      }
      case 'response.completed':
      case 'response.incomplete': {
        const response = isRecord(data.response) ? data.response : {};
        ensureStarted(response, out);
        for (const key of [...open.keys()]) stop(key, out);
        const status = data.type === 'response.incomplete' ? 'incomplete' : response.status;
        out.push({ type: 'message_delta', stopReason: stopReasonOf({ ...response, status }, called, refused), usage: parseUsage(response.usage) });
        out.push({ type: 'message_stop' });
        done = true;
        return;
      }
      case 'response.failed': {
        const response = isRecord(data.response) ? data.response : {};
        done = true;
        out.push({ type: 'error', ...parseError(isRecord(response.error) ? response.error : {}) });
        return;
      }
      case 'error':
        done = true;
        out.push({ type: 'error', ...parseError(isRecord(data.error) ? data.error : data) });
        return;
      default:
        return;
    }
  }

  return {
    process(chunk) {
      buffer += chunk.replace(/\r/g, '');
      const out: IRStreamEvent[] = [];
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (done) continue;
        const line = frame.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        let data: unknown;
        try {
          data = JSON.parse(line.slice(5));
        } catch {
          continue;
        }
        if (!isRecord(data)) continue;
        // An "error" event's own type is its name, not the error's.
        onEvent(data.type === undefined && isRecord(data.error) ? { ...data, type: 'error' } : data, out);
      }
      return out;
    },
    // A stream that ended early: the app's side closes what is open.
    flush: () => [],
  };
}

// ─── createStreamSerializer (IR events → Responses SSE) ───────────────────

function createStreamSerializer(ctx: TranslationContext): IRStreamSerializer {
  const id = `resp_${ctx.requestId}`;
  const createdAt = now();
  let model = ctx.srcModel ?? ctx.dstModel;
  let sequence = 0;
  let started = false;
  let done = false;
  let stop: IRStopReason = 'end_turn';
  const usage: IRUsage = { inputTokens: 0, outputTokens: 0 };
  const output: Json[] = [];
  /** Blocks under way, by the IR's index. `item` is what the app was told, still empty. */
  const open = new Map<number, { at: number; block: IRResponseBlock; item: Json; text: string }>();

  const emit = (type: string, data: Json) => `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...data })}\n\n`;
  const response = (more: Json) => responseObject(ctx, id, model, createdAt, more);

  function begin(): string {
    if (started) return '';
    started = true;
    return emit('response.created', { response: response({}) }) + emit('response.in_progress', { response: response({}) });
  }

  function onStart(event: Extract<IRStreamEvent, { type: 'content_block_start' }>): string {
    const at = output.length;
    const block: IRResponseBlock = event.block.type === 'tool_use'
      ? { type: 'tool_use', id: event.block.id, name: event.block.name, input: {} }
      : { type: event.block.type, text: '' };
    const whole = outputItem(ctx, block, at);
    const item: Json = { ...whole, ...(whole.type === 'reasoning' ? {} : { status: 'in_progress' }) };
    if (item.type === 'message') item.content = [];
    if (item.type === 'function_call') item.arguments = '';
    if (item.type === 'custom_tool_call') item.input = '';
    output.push(item);
    open.set(event.index, { at, block, item, text: '' });
    let out = emit('response.output_item.added', { output_index: at, item });
    if (item.type === 'message') {
      out += emit('response.content_part.added', {
        item_id: item.id, output_index: at, content_index: 0, part: { type: 'output_text', text: '', annotations: [], logprobs: [] },
      });
    }
    return out;
  }

  function onStop(index: number): string {
    const entry = open.get(index);
    if (!entry) return '';
    open.delete(index);
    const { at, block, text } = entry;
    if (block.type === 'tool_use') block.input = parseArguments(text);
    else block.text = text;
    const item = outputItem(ctx, block, at);
    // Exactly what the model wrote, not its JSON written anew.
    if (item.type === 'function_call' && text) item.arguments = text;
    output[at] = item;
    const where = { item_id: item.id, output_index: at };
    let out = '';
    if (item.type === 'message') {
      const part = (item.content as Json[])[0];
      out += emit('response.output_text.done', { ...where, content_index: 0, text, logprobs: [] });
      out += emit('response.content_part.done', { ...where, content_index: 0, part });
    } else if (item.type === 'function_call') {
      out += emit('response.function_call_arguments.done', { ...where, name: item.name, arguments: item.arguments });
    } else if (item.type === 'custom_tool_call') {
      // Its text is inside JSON until the call is complete, so it comes in one piece.
      if (item.input) out += emit('response.custom_tool_call_input.delta', { ...where, delta: item.input });
      out += emit('response.custom_tool_call_input.done', { ...where, input: item.input });
    } else if (item.type === 'reasoning' && text) {
      out += emit('response.reasoning_summary_text.done', { ...where, summary_index: 0, text });
      out += emit('response.reasoning_summary_part.done', { ...where, summary_index: 0, part: { type: 'summary_text', text } });
    }
    return out + emit('response.output_item.done', { output_index: at, item });
  }

  function onDelta(index: number, delta: string): string {
    const entry = open.get(index);
    if (!entry || !delta) return '';
    const first = entry.text === '';
    entry.text += delta;
    const where = { item_id: entry.item.id, output_index: entry.at };
    switch (entry.item.type) {
      case 'message':
        return emit('response.output_text.delta', { ...where, content_index: 0, delta, logprobs: [] });
      case 'function_call':
        return emit('response.function_call_arguments.delta', { ...where, delta });
      case 'reasoning':
        return (first ? emit('response.reasoning_summary_part.added', { ...where, summary_index: 0, part: { type: 'summary_text', text: '' } }) : '')
          + emit('response.reasoning_summary_text.delta', { ...where, summary_index: 0, delta });
      default:
        return '';
    }
  }

  function fail(error: { message: string; code: string }): string {
    done = true;
    return begin() + emit('response.failed', { response: response({ status: 'failed', error, output: output.filter((i) => i.status !== 'in_progress') }) });
  }

  function onEvent(event: IRStreamEvent): string {
    switch (event.type) {
      case 'message_start':
        if (ctx.srcModel == null && event.model) model = event.model;
        Object.assign(usage, event.usage);
        return begin();
      case 'content_block_start':
        return begin() + onStart(event);
      case 'text_delta':
      case 'thinking_delta':
        return onDelta(event.index, event.text);
      case 'tool_input_delta':
        return onDelta(event.index, event.partialJson);
      case 'thinking_signature': {
        const block = open.get(event.index)?.block;
        if (block?.type === 'thinking') block.signature = event.signature;
        return '';
      }
      case 'content_block_stop':
        return onStop(event.index);
      case 'message_delta':
        if (event.stopReason) stop = event.stopReason;
        Object.assign(usage, event.usage);
        return '';
      case 'message_stop': {
        let out = begin();
        for (const index of [...open.keys()]) out += onStop(index);
        done = true;
        const end = endOf(stop);
        return out + emit(`response.${end.status}`, { response: response({ ...end, output, usage: usageObject(usage) }) });
      }
      case 'error':
        return fail({ code: openaiErrorCode(event.error) ?? openaiErrorType(event.error), message: event.error.message });
    }
  }

  return {
    process(events) {
      let out = '';
      for (const event of events) if (!done) out += onEvent(event);
      return out;
    },
    // The provider's stream broke off: say so, rather than pass half an
    // answer off as a whole one. Clients such as Codex then try again.
    flush: () => (done ? '' : fail({ code: 'server_error', message: 'The provider ended its reply early.' })),
  };
}
