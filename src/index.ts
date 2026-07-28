/**
 * @punktechnologies/sdk — developer-facing client for the Punk gateway.
 *
 * Point your agent's gateway traffic at Punk, wrap your tools with
 * `traceTool`, and the runtime observes, caches, learns and (after replay +
 * shadow proof) routes repeated work through deterministic artifacts.
 */

import { cleanHeaderIdentityValue, cleanIdentityValue, normalizeBaseUrl, normalizeRequestTimeoutMs, optionOrEnv } from "./internal/config";
import { DEFAULT_APP } from "./internal/constants";
import { HttpTransport } from "./internal/transport";
import { ToolClient } from "./internal/tool-client";
import { ModelClients } from "./internal/model-clients";
import { RuntimeResources } from "./internal/resources";
import { RunContext } from "./internal/run-context";
import type {
  Artifact,
  McpServerRecord,
  McpTestResult,
  Pattern,
  RouteExplanation,
  SavingsSummary,
  SideEffectLevel,
  SideEffectRecord,
  TraceEventType,
  TrustLane,
  WebActionIntent,
} from "./types.js";

// Local mirrors of the @punk/trace-schema contracts (keeps the published SDK
// dependency-free). Re-exported so consumers can type their own code.
export type * from "./types.js";
export type * from "./contracts.js";
export { PunkApiResponseError } from "./errors.js";
export type { PunkApiResponseEvidence } from "./errors.js";

import type { PunkOptions, ChatParams, ChatResult, AnthropicMessageParams, AnthropicMessageResult, ChatStreamChunk, AnthropicMessageStreamChunk, PunkIdentityHeadersOptions, PunkClientConfigOptions, PunkOpenAIConfig, PunkAnthropicConfig, PunkVercelOpenAICompatibleConfig, PunkLangChainConfig, RunListOptions, RunListPage, RunSavings, RunWaitOptions, PunkReceipt, EvidencePacket, FeedbackMetricsInput, WebFetchResult, WebSessionSummary, WebSessionOpenResult, WebActResult, LearningReport, RunDetail, ArtifactDetail, CacheStats, GatewayModel, ToolDefinition, TracedTool } from "./contracts.js";

export const PUNK_CHORUS_MODEL = "punk/chorus" as const;
/** @deprecated Use PUNK_CHORUS_MODEL. */
export const PUNK_MODEL = PUNK_CHORUS_MODEL;

const RESERVED_IDENTITY_HEADER_OPTIONS: Record<string, string> = {
  authorization: "apiKey",
  "x-punk-app": "app",
  "x-punk-agent": "agent",
  "x-punk-subject": "subject",
};

function mergeExtraIdentityHeaders(
  target: Record<string, string>,
  extra: Record<string, string | undefined> | undefined,
): void {
  if (!extra) return;
  for (const [key, value] of Object.entries(extra)) {
    if (typeof value !== "string" || value.trim().length === 0) continue;
    const normalizedKey = key.trim().toLowerCase();
    const option = RESERVED_IDENTITY_HEADER_OPTIONS[normalizedKey];
    if (option) {
      throw new Error(
        `Punk SDK reserves '${key.trim()}'; configure '${option}' instead of overriding it through headers`,
      );
    }
    target[key] = value;
  }
}

export function punkChorusChat(
  params: Omit<ChatParams, "model"> & { model?: typeof PUNK_CHORUS_MODEL },
): ChatParams {
  return { ...params, model: PUNK_CHORUS_MODEL };
}

/** @deprecated Use punkChorusChat. */
export const punkModelChat = punkChorusChat;

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export class Punk {
  readonly baseUrl: string;
  readonly app: string;
  readonly agent?: string;
  readonly subject?: string;
  private readonly apiKey?: string;
  private readonly runContext = new RunContext();
  private readonly transport: HttpTransport;
  private readonly modelClients: ModelClients;
  private readonly resources: RuntimeResources;
  private readonly tools: ToolClient;

  constructor(opts: PunkOptions = {}) {
    this.baseUrl = normalizeBaseUrl(optionOrEnv(opts, "baseUrl", "PUNK_BASE_URL"));
    this.apiKey = cleanIdentityValue(optionOrEnv(opts, "apiKey", "PUNK_API_KEY"));
    this.app = cleanHeaderIdentityValue("app", optionOrEnv(opts, "app", "PUNK_APP")) ?? DEFAULT_APP;
    this.agent = cleanHeaderIdentityValue("agent", optionOrEnv(opts, "agent", "PUNK_AGENT"));
    this.subject = cleanHeaderIdentityValue("subject", optionOrEnv(opts, "subject", "PUNK_SUBJECT"));
    this.transport = new HttpTransport(this.baseUrl, this.apiKey, normalizeRequestTimeoutMs(opts.requestTimeoutMs));
    this.modelClients = new ModelClients(this.transport, this);
    this.resources = new RuntimeResources(this.transport);
    this.tools = new ToolClient(this.transport, this.runContext, this);
  }

  readonly gateway = {
    chat: (params: ChatParams): Promise<ChatResult> => this.chat(params),
    streamChat: (params: ChatParams): AsyncIterable<ChatStreamChunk> => this.streamChat(params),
    stream: (params: ChatParams): AsyncIterable<ChatStreamChunk> => this.chatStream(params),
  };

  readonly models = {
    list: (): Promise<GatewayModel[]> => this.resources.listModels(),
  };

  readonly openai = {
    chat: (params: ChatParams): Promise<ChatResult> => this.chat(params),
    streamChat: (params: ChatParams): AsyncIterable<ChatStreamChunk> => this.streamChat(params),
    stream: (params: ChatParams): AsyncIterable<ChatStreamChunk> => this.chatStream(params),
    config: (opts?: PunkClientConfigOptions): PunkOpenAIConfig => this.openAIConfig(opts),
  };

  readonly anthropic = {
    messages: (params: AnthropicMessageParams): Promise<AnthropicMessageResult> =>
      this.messages(params),
    streamMessages: (params: AnthropicMessageParams): AsyncIterable<AnthropicMessageStreamChunk> =>
      this.streamMessages(params),
    stream: (params: AnthropicMessageParams): AsyncIterable<AnthropicMessageStreamChunk> =>
      this.messagesStream(params),
    config: (opts?: PunkClientConfigOptions): PunkAnthropicConfig => this.anthropicConfig(opts),
  };

  identityHeaders(opts: PunkIdentityHeadersOptions = {}): Record<string, string> {
    const includeAuthorization = opts.includeAuthorization !== false;
    const headers: Record<string, string> = {};
    if (opts.includeContentType === true) headers["Content-Type"] = "application/json";
    if (includeAuthorization && this.apiKey) headers["Authorization"] = `Bearer ${this.apiKey}`;
    const app = cleanHeaderIdentityValue("app", opts.app) ?? this.app;
    const agent = cleanHeaderIdentityValue("agent", opts.agent) ?? this.agent;
    const subject = cleanHeaderIdentityValue("subject", opts.subject) ?? this.subject;
    headers["X-Punk-App"] = app;
    if (agent) headers["X-Punk-Agent"] = agent;
    if (subject) headers["X-Punk-Subject"] = subject;
    mergeExtraIdentityHeaders(headers, opts.headers);
    return headers;
  }

  openAIConfig(opts: PunkClientConfigOptions = {}): PunkOpenAIConfig {
    const baseUrl = normalizeBaseUrl(opts.baseUrl ?? this.baseUrl);
    const apiKey = cleanIdentityValue(opts.apiKey) ?? this.apiKey ?? "punk-local";
    return {
      baseURL: `${baseUrl}/v1`,
      apiKey,
      defaultHeaders: this.identityHeaders({ ...opts, includeAuthorization: false }),
    };
  }

  anthropicConfig(opts: PunkClientConfigOptions = {}): PunkAnthropicConfig {
    const baseUrl = normalizeBaseUrl(opts.baseUrl ?? this.baseUrl);
    const authToken = cleanIdentityValue(opts.apiKey) ?? this.apiKey ?? "punk-local";
    return {
      baseURL: baseUrl,
      authToken,
      defaultHeaders: this.identityHeaders({ ...opts, includeAuthorization: true }),
    };
  }

  vercelAIConfig(opts: PunkClientConfigOptions = {}): PunkVercelOpenAICompatibleConfig {
    return this.vercelOpenAICompatibleConfig(opts);
  }

  vercelOpenAICompatibleConfig(opts: PunkClientConfigOptions = {}): PunkVercelOpenAICompatibleConfig {
    const baseUrl = normalizeBaseUrl(opts.baseUrl ?? this.baseUrl);
    return {
      name: cleanIdentityValue(opts.name) ?? "punk",
      baseURL: `${baseUrl}/v1`,
      apiKey: cleanIdentityValue(opts.apiKey) ?? this.apiKey ?? "punk-local",
      headers: this.identityHeaders({ ...opts, includeAuthorization: false }),
      includeUsage: opts.includeUsage ?? true,
    };
  }

  langChainConfig(opts: PunkClientConfigOptions = {}): PunkLangChainConfig {
    const baseUrl = normalizeBaseUrl(opts.baseUrl ?? this.baseUrl);
    return {
      apiKey: cleanIdentityValue(opts.apiKey) ?? this.apiKey ?? "punk-local",
      configuration: {
        baseURL: `${baseUrl}/v1`,
        defaultHeaders: this.identityHeaders({ ...opts, includeAuthorization: false }),
      },
    };
  }

  currentRunId(): string | undefined {
    return this.runContext.current();
  }

  async withRun<T>(
    run: string | { runId?: string | null | undefined },
    fn: () => T | Promise<T>,
  ): Promise<Awaited<T>> {
    return this.runContext.withRun(run, fn);
  }

  // -- chat -----------------------------------------------------------------

  /** Send an OpenAI-compatible chat completion through the gateway. */
  chat(params: ChatParams): Promise<ChatResult> {
    return this.modelClients.chat(params);
  }

  streamChat(params: ChatParams): AsyncIterable<ChatStreamChunk> {
    return this.modelClients.streamChat(params);
  }

  chatStream(params: ChatParams): AsyncIterable<ChatStreamChunk> {
    return this.modelClients.chatStream(params);
  }

  /** Send an Anthropic-compatible Messages request through the gateway. */
  messages(params: AnthropicMessageParams): Promise<AnthropicMessageResult> {
    return this.modelClients.messages(params);
  }

  streamMessages(params: AnthropicMessageParams): AsyncIterable<AnthropicMessageStreamChunk> {
    return this.modelClients.streamMessages(params);
  }

  messagesStream(params: AnthropicMessageParams): AsyncIterable<AnthropicMessageStreamChunk> {
    return this.modelClients.messagesStream(params);
  }

  // -- traced tools ------------------------------------------------------------
  traceTool<TArgs, TResult>(def: ToolDefinition<TArgs, TResult>): TracedTool<TArgs, TResult> {
    return this.tools.traceTool(def);
  }

  trace(runId: string, type: TraceEventType | string, payload: Record<string, unknown>): Promise<void> {
    return this.tools.trace(runId, type, payload);
  }

  // -- feedback and runtime resources ------------------------------------------
  feedback(runId: string, rating: 1 | -1, correction?: string): Promise<void> {
    return this.resources.feedback(runId, rating, correction);
  }

  feedbackMetrics(runId: string, feedback: FeedbackMetricsInput): Promise<void> {
    return this.resources.feedbackMetrics(runId, feedback);
  }

  fetchSom(url: string, opts?: { bypassCache?: boolean }): Promise<WebFetchResult> {
    return this.resources.fetchSom(url, opts);
  }

  readonly web = {
    openSession: (url: string): Promise<WebSessionOpenResult> => this.resources.web.openSession(url),
    act: (sessionId: string, intent: WebActionIntent): Promise<WebActResult> => this.resources.web.act(sessionId, intent),
    closeSession: (sessionId: string): Promise<{ ok: true }> => this.resources.web.closeSession(sessionId),
    listSessions: (): Promise<{ sessions: WebSessionSummary[] }> => this.resources.web.listSessions(),
  };

  readonly mcp = {
    listServers: (): Promise<McpServerRecord[]> => this.resources.mcp.listServers(),
    createServer: (server: { name: string; transport: "stdio" | "http"; command?: string; args?: string[]; url?: string; env?: Record<string, string>; headers?: Record<string, string>; enabled?: boolean }): Promise<McpServerRecord> => this.resources.mcp.createServer(server),
    testServer: (id: string): Promise<McpTestResult> => this.resources.mcp.testServer(id),
  };

  readonly memory = {
    recordInfluence: (runId: string, influence: { source: string; trustLane: TrustLane; contentHash?: string }) => this.resources.memory.recordInfluence(runId, influence),
  };

  ingestPrompt(source: string, prompt: string, opts?: { sessionId?: string; metadata?: Record<string, unknown> }): Promise<{ runId: string }> { return this.resources.ingestPrompt(source, prompt, opts); }
  savings(): Promise<SavingsSummary> { return this.resources.savings(); }
  patterns(): Promise<Pattern[]> { return this.resources.patterns(); }
  artifacts(): Promise<Artifact[]> { return this.resources.artifacts(); }
  listRuns(options: RunListOptions = {}): Promise<RunListPage> { return this.resources.listRuns(options); }
  artifactDetail(id: string): Promise<ArtifactDetail> { return this.resources.artifactDetail(id); }
  runDetail(id: string): Promise<RunDetail> { return this.resources.runDetail(id); }
  explain(runId: string): Promise<RouteExplanation | null> { return this.resources.explain(runId); }
  savingsForRun(runId: string): Promise<RunSavings> { return this.resources.savingsForRun(runId); }
  sideEffectsForRun(runId: string): Promise<SideEffectRecord[]> { return this.resources.sideEffectsForRun(runId); }
  waitForRun(runId: string, opts: RunWaitOptions = {}): Promise<RunDetail> { return this.resources.waitForRun(runId, opts); }
  watchRun(runId: string, opts: RunWaitOptions = {}): AsyncIterable<RunDetail> { return this.resources.watchRun(runId, opts); }
  receipt(id: string): Promise<PunkReceipt> { return this.resources.receipt(id); }
  evidencePacket(runId: string): Promise<EvidencePacket> { return this.resources.evidencePacket(runId); }
  cacheStats(): Promise<CacheStats> { return this.resources.cacheStats(); }
  learningTick(): Promise<LearningReport> { return this.resources.learningTick(); }
  promoteArtifact(id: string, reason = "SDK artifact promotion"): Promise<Artifact> { return this.resources.promoteArtifact(id, reason); }
  rollbackArtifact(id: string, reason: string): Promise<Artifact> { return this.resources.rollbackArtifact(id, reason); }
  quarantineArtifact(id: string, reason: string): Promise<Artifact> { return this.resources.quarantineArtifact(id, reason); }

  // -- tool-result cache -------------------------------------------------------
  toolCacheCheck(
    toolName: string,
    args: unknown,
    sideEffectLevel?: SideEffectLevel,
    schemaFp?: string,
    permissionScopeFp?: string,
  ): Promise<{ hit: boolean; result?: unknown }> {
    return this.tools.toolCacheCheck(toolName, args, sideEffectLevel, schemaFp, permissionScopeFp);
  }

  toolCacheStore(
    toolName: string,
    args: unknown,
    result: unknown,
    ttlSeconds?: number,
    sideEffectLevel?: SideEffectLevel,
    schemaFp?: string,
    permissionScopeFp?: string,
  ): Promise<void> {
    return this.tools.toolCacheStore(toolName, args, result, ttlSeconds, sideEffectLevel, schemaFp, permissionScopeFp);
  }

}

export default Punk;
