import type {
  Artifact,
  ArtifactEvaluation,
  Pattern,
  PromotionGateStatus,
  RouteType,
  Run,
  SideEffectLevel,
  SideEffectRecord,
  SomDiff,
  SomSnapshot,
  TraceEvent,
  WebActionResult,
} from "./types.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface PunkOptions {
  /** Punk hosted gateway origin. Default: https://app.punktechnologies.com */
  baseUrl?: string;
  /** Hosted Punk tenant API key used as the bearer token. */
  apiKey?: string;
  /**
   * Deadline for control-plane, evidence, trace, and tool-cache requests.
   * Model calls keep their caller-provided AbortSignal semantics. Default: 30000.
   */
  requestTimeoutMs?: number;
  /** Logical application name, sent as X-Punk-App. Default: "default-app". */
  app?: string;
  /** Agent identity, sent as X-Punk-Agent. */
  agent?: string;
  /** Pseudonymous end-user identifier, sent as X-Punk-Subject. */
  subject?: string;
}

/** One model selector accepted by Punk's gateway routing catalog. */
export interface GatewayModel {
  id: string;
  object: "model";
  created: number;
  owned_by: string;
}

export type PunkLatencyMode =
  | "fast"
  | "balanced"
  | "deep"
  | "maximum_quality"
  | (string & {});

export type PunkQualityMode =
  | "economy"
  | "balanced"
  | "frontier_optional"
  | "maximum_quality"
  | (string & {});

export type PunkReceiptMode =
  | "off"
  | "none"
  | "summary"
  | "full"
  | (string & {});

export type PunkCircuitMode =
  | "off"
  | "reuse"
  | "learn"
  | (string & {});

export type PunkAuditLevel =
  | "minimal"
  | "standard"
  | "full"
  | (string & {});

export type PunkResearchMode =
  | "off"
  | "som"
  | "plasmate"
  | "deep"
  | (string & {});

export type PunkModelClass =
  | "commercial"
  | "frontier"
  | "open_weight"
  | "local"
  | (string & {});

export interface PunkChorusMetadata {
  requestId?: string;
  workflowId?: string;
  tenantHint?: string;
  labels?: string[];
  [key: string]: unknown;
}

export interface PunkChorusOptions {
  budget_limit_usd?: number;
  latency_mode?: PunkLatencyMode;
  quality_mode?: PunkQualityMode;
  policy_profile?: string;
  receipt_mode?: PunkReceiptMode;
  circuit_mode?: PunkCircuitMode;
  shadow_mode?: boolean;
  audit_level?: PunkAuditLevel;
  /** Enable the governed SOTA mix preset for maximum-quality Chorus runs. */
  sota_mix?: boolean;
  research_mode?: PunkResearchMode;
  research_max_queries?: number;
  research_max_sources?: number;
  research_context_chars?: number;
  live_panel_models?: string[] | string;
  live_synthesis_model?: string;
  live_synthesis_required?: boolean;
  live_synthesis_max_tokens?: number;
  /** Compatibility alias for live_synthesis_model. */
  answer_model?: string;
  /** Compatibility alias for live_synthesis_max_tokens. */
  answer_max_tokens?: number;
  local_only?: boolean;
  allowed_model_classes?: PunkModelClass[];
  blocked_providers?: string[];
  /** Punk Chorus metadata forwarded in the OpenAI-compatible request body. */
  chorus?: PunkChorusMetadata;
}

export interface ChatParams extends PunkChorusOptions {
  model: string;
  /**
   * OpenAI-compatible conversation transcript. Tool continuations use an
   * assistant message carrying `tool_calls`, followed by one `tool` message
   * per call with the matching `tool_call_id`.
   */
  messages: ChatMessage[];
  /** Cancel the gateway request and its in-flight provider work. Never sent in the JSON body. */
  signal?: AbortSignal;
  /**
   * End-to-end deadline for this buffered SDK call in milliseconds.
   * Default: 150000. Streaming helpers remain controlled by `signal`.
   */
  bufferedTimeoutMs?: number;
  /** Skip Punk response-cache serving for this call. */
  cacheBypass?: boolean;
  /** Skip Punk response-cache serving and prevent this call from populating response caches. */
  cacheNoStore?: boolean;
  temperature?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  top_p?: number;
  /** Stable, preferably hashed end-user identity (maximum 64 characters) used by OpenAI and Punk's safety-scoped routing. */
  safety_identifier?: string;
  response_format?: unknown;
  tools?: ChatTool[];
  tool_choice?: unknown;
}

/**
 * OpenAI-compatible chat message accepted by Punk's gateway.
 *
 * The gateway validates role-specific combinations at runtime: assistant
 * messages may use null content only when they carry a refusal or tool calls,
 * and tool messages require the id of the immediately preceding call.
 */
export interface ChatMessage {
  role: string;
  content: string | ChatContentPart[] | null;
  name?: string;
  refusal?: string | null;
  tool_call_id?: string;
  tool_calls?: ChatToolCall[];
}

export interface ChatTextContentPart {
  type: "text" | "input_text";
  text: string;
}

export interface ChatImageUrl {
  url: string;
  detail?: "auto" | "low" | "high" | (string & {});
}

export type ChatImageContentPart =
  | { type: "image_url"; image_url: ChatImageUrl }
  | { type: "input_image" | "image"; image_url: string | ChatImageUrl; file_id?: never }
  | { type: "input_image" | "image"; file_id: string; image_url?: never };

export type ChatFileContentPart =
  | { type: "input_file" | "file"; file: Record<string, unknown>; file_id?: never }
  | { type: "input_file" | "file"; file_id: string; file?: never };

export type ChatAudioContentPart =
  | { type: "input_audio" | "audio"; input_audio: Record<string, unknown>; audio?: never }
  | { type: "input_audio" | "audio"; audio: Record<string, unknown>; input_audio?: never };

/** OpenAI-compatible input parts accepted and preserved by Punk's chat gateway. */
export type ChatContentPart =
  | ChatTextContentPart
  | ChatImageContentPart
  | ChatFileContentPart
  | ChatAudioContentPart;

export interface ChatTool {
  type?: "function";
  function?: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
    sideEffectLevel?: SideEffectLevel;
    ttlSeconds?: number;
  };
  name?: string;
  description?: string;
  parameters?: Record<string, unknown>;
  sideEffectLevel?: SideEffectLevel;
  ttlSeconds?: number;
}

export interface ChatToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatResult {
  content: string;
  /** Provider safety-refusal text when the OpenAI-compatible wire carries it separately. */
  refusal?: string;
  toolCalls: ChatToolCall[];
  runId: string;
  route: string;
  raw: any;
  usage?: PunkUsage;
  model?: string;
  provider?: string;
  /** OpenAI choices[0].finish_reason, for example stop, length, or tool_calls. */
  finishReason?: string;
}

export interface PunkUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  raw: unknown;
}

export interface AnthropicContentBlock {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface AnthropicMessageParams extends PunkChorusOptions {
  model: string;
  max_tokens: number;
  /**
   * Anthropic beta feature tokens sent through the `anthropic-beta` header.
   * Tokens are validated and never serialized into the Messages JSON body.
   */
  betas?: readonly string[];
  /** Cancel the gateway request and its in-flight provider work. Never sent in the JSON body. */
  signal?: AbortSignal;
  /**
   * End-to-end deadline for this buffered SDK call in milliseconds.
   * Default: 150000. Streaming helpers remain controlled by `signal`.
   */
  bufferedTimeoutMs?: number;
  /** Skip Punk response-cache serving for this call. */
  cacheBypass?: boolean;
  /** Skip Punk response-cache serving and prevent this call from populating response caches. */
  cacheNoStore?: boolean;
  messages: Array<{
    role: "user" | "assistant" | (string & {});
    content: string | AnthropicContentBlock[];
  }>;
  system?: string | AnthropicContentBlock[];
  temperature?: number;
  top_p?: number;
  top_k?: number;
  stop_sequences?: string[];
  tools?: unknown[];
  tool_choice?: unknown;
  metadata?: Record<string, unknown>;
}

export interface AnthropicMessageResult {
  content: string;
  contentBlocks: AnthropicContentBlock[];
  runId: string;
  route: string;
  raw: any;
  usage?: PunkUsage;
  model?: string;
  provider?: string;
  stopReason?: string;
}

export interface ChatStreamChunk {
  type: "delta" | "done";
  /**
   * Visible text for this chunk. Refusal-only deltas are mirrored here so
   * existing consumers that concatenate content do not turn safe stops into
   * blank answers.
   */
  content: string;
  /** Provider safety-refusal text carried by this individual delta. */
  refusal?: string;
  toolCalls: ChatToolCall[];
  runId: string;
  route: string;
  raw?: any;
  usage?: PunkUsage;
  model?: string;
  provider?: string;
  /** Present once the upstream stream reports a terminal finish_reason. */
  finishReason?: string;
}

export interface AnthropicMessageStreamChunk {
  type: "delta" | "done";
  content: string;
  /** Cumulative, OpenAI-shaped tool calls assembled from tool_use input deltas. */
  toolCalls: ChatToolCall[];
  runId: string;
  route: string;
  event?: string;
  raw?: any;
  usage?: PunkUsage;
  model?: string;
  provider?: string;
  /** Present on the done chunk when message_delta reported stop_reason. */
  stopReason?: string;
}

export interface PunkIdentityHeadersOptions {
  /** Include Authorization when this client has an API key. Default: true. */
  includeAuthorization?: boolean;
  /** Include Content-Type: application/json. Default: false. */
  includeContentType?: boolean;
  /** Override the X-Punk-App value for this config object. */
  app?: string;
  /** Override the X-Punk-Agent value for this config object. */
  agent?: string;
  /** Override the X-Punk-Subject value for this config object. */
  subject?: string;
  /**
   * Extra non-identity headers to merge last. Blank values are ignored.
   * Authorization and X-Punk-App/Agent/Subject must use their dedicated options.
   */
  headers?: Record<string, string | undefined>;
}

export interface PunkClientConfigOptions extends PunkIdentityHeadersOptions {
  baseUrl?: string;
  apiKey?: string;
  name?: string;
  includeUsage?: boolean;
}

export interface PunkOpenAIConfig {
  baseURL: string;
  apiKey: string;
  defaultHeaders: Record<string, string>;
}

export interface PunkAnthropicConfig {
  baseURL: string;
  authToken: string;
  defaultHeaders: Record<string, string>;
}

export interface PunkVercelOpenAICompatibleConfig {
  name: string;
  baseURL: string;
  apiKey: string;
  headers: Record<string, string>;
  includeUsage: boolean;
}

export interface PunkLangChainConfig {
  apiKey: string;
  configuration: {
    baseURL: string;
    defaultHeaders: Record<string, string>;
  };
}

export interface RunSavings {
  runId: string;
  route?: string;
  status: Run["status"];
  costUsd: number;
  savedUsd: number;
  ghostSavedUsd: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
}

export interface RunListOptions {
  /** Page size. The gateway accepts 1–500 and defaults to 100. */
  limit?: number;
  /** Zero-based page offset. Bounded by the gateway to 10,000. */
  offset?: number;
  route?: RouteType | "unknown" | "all";
  status?: Run["status"] | "unknown" | "all";
  provider?: string;
  model?: string;
  /** ISO timestamp, Unix seconds/milliseconds, or Date. */
  since?: string | number | Date;
}

export interface RunListWindow {
  limit: number;
  offset: number;
  shown: number;
  total: number;
  start: number;
  end: number;
  previousOffset: number | null;
  nextOffset: number | null;
  route: RouteType | "unknown" | "all";
  status: Run["status"] | "unknown" | "all";
  provider: string | null;
  model: string | null;
  since: number | null;
  hasMore: boolean;
  /** Present when the gateway repaired a stale caller offset. */
  requestedOffset?: number;
}

export interface RunListPage {
  runs: Run[];
  window: RunListWindow;
  facets: {
    totalRuns: number;
    routes: Record<string, number>;
    statuses: Record<string, number>;
  };
}

export interface RunWaitOptions {
  pollIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type FeedbackMetricScalar = boolean | number | string;

export interface ScoredFeedbackMetric {
  score: FeedbackMetricScalar;
  reason: string;
}

/** Nested metric namespaces are flattened and bounded by the gateway. */
export type FeedbackMetricValue =
  | FeedbackMetricScalar
  | ScoredFeedbackMetric
  | { [name: string]: FeedbackMetricValue };

/** Application outcome evidence attached to one settled run. */
export interface FeedbackMetricsInput {
  metrics: Record<string, FeedbackMetricValue>;
  optimize: "max" | "min";
  tags?: Record<string, string>;
  source: string;
  evaluator?: {
    name: string;
    version?: string;
  };
}

export interface PunkReceipt {
  id?: string;
  runId?: string;
  route?: string;
  chorus?: PunkChorusMetadata;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface EvidencePacket {
  punkEvidencePacket?: number;
  summary?: Record<string, unknown>;
  routeExplanation?: unknown;
  events?: unknown[];
  chorus?: PunkChorusMetadata;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface WebFetchResult {
  som: SomSnapshot;
  source: string; // "plasmate" | "builtin" | "cache"
  cached: boolean;
  /** Canonical observed URL after redirects and fragment normalization. */
  url: string;
  /** Caller-supplied URL after server-side trim/canonicalization, before redirects. */
  requestedUrl: string;
  htmlBytes: number;
  somBytes: number;
  tokensSavedEstimate: number;
  diff?: SomDiff;
  context: string;
}

export interface WebSessionSummary {
  id: string;
  url: string;
  source: string; // "plasmate" | "builtin"
  openedAt: number;
  ageMs: number;
}

export interface WebSessionOpenResult {
  sessionId: string;
  som: SomSnapshot;
  source: string; // "plasmate" | "builtin"
  session: WebSessionSummary;
  context: string;
}

export interface WebActResult {
  result: WebActionResult;
  som: SomSnapshot;
  diff?: SomDiff;
  session: WebSessionSummary;
  context: string;
}

export interface LearningReport {
  artifactsSynthesized: number;
  promotionsEligible: string[];
  autoPromoted: string[];
  synthesisReports?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface RunDetail {
  run: Run;
  events: TraceEvent[];
  sideEffects: SideEffectRecord[];
}

export interface ArtifactDetail {
  artifact: Artifact;
  evaluations: ArtifactEvaluation[];
  pattern: Pattern | null;
  promotionGate?: PromotionGateStatus;
}

export interface CacheStats {
  stats: Array<{ cacheType: string; entries: number; hits: number }>;
  bookkeepingStats?: Array<{ cacheType: string; entries: number; hits: number }>;
  totals?: {
    servingEntries: number;
    servingHits: number;
    bookkeepingEntries: number;
    bookkeepingHits: number;
  };
}

export interface ToolDefinition<TArgs, TResult> {
  name: string;
  /** 0 pure … 4 high-impact. Undeclared tools are treated as level 3 (conservative). */
  sideEffectLevel?: SideEffectLevel;
  /**
   * Resolve the stable, non-secret idempotency key for one write invocation.
   * Punk records the key as structured side-effect evidence; the tool handler
   * remains responsible for sending it to the external system.
   */
  idempotencyKey?: (args: TArgs) => string | undefined;
  /** Read-only tools (level <= 1) with a TTL participate in the tool-result cache. */
  ttlSeconds?: number;
  /** Optional schema/version fingerprint used to isolate tool-result cache entries across contract changes. */
  schemaFp?: string;
  /**
   * @deprecated Punk derives tool-cache permission scope from current
   * server-owned principal, grant, connector, credential, and policy state.
   * This value is ignored.
   */
  permissionScopeFp?: string;
  execute: (args: TArgs) => Promise<TResult> | TResult;
}

export type TracedTool<TArgs, TResult> = (
  args: TArgs,
  ctx?: { runId?: string },
) => Promise<TResult>;
