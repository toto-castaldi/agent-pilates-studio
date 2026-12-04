// Pure usage-metrics policy (REQ-OPS-011). The gateway measures, the broker
// adds the turn kind it decided and the teacher; this module validates the
// measurement and derives the stored row. No I/O, clock or random source here.
// The broker runs it through usage-event-runner.mjs, as for identity-flow.ts.

// Fixed gateway log event when an event cannot be handed to the broker or
// written (hermes/pilates_trusted.py): no field, number, text or name.
export const USAGE_EVENT_FAILED = 'usage_event_failed';
export const TURN_KINDS = ['agent', 'management', 'fixed', 'rejected_command'] as const;
export type TurnKind = (typeof TURN_KINDS)[number];
export const SEND_OUTCOMES = ['sent', 'refused', 'network', 'none'] as const;
export type SendOutcome = (typeof SEND_OUTCOMES)[number];
export const REQUEST_PURPOSES = ['main', 'compression', 'title', 'other'] as const;
export type RequestPurpose = (typeof REQUEST_PURPOSES)[number];
// Why a compaction ran (REQ-OPS-013): resume after inactivity, threshold, or any other trigger.
export const COMPACTION_REASONS = ['resume', 'threshold', 'other'] as const;
export type CompactionReason = (typeof COMPACTION_REASONS)[number];
// Committed, nothing to summarize (skipped or not worth committing), failed, blocked by Hermes' cooldown.
export const COMPACTION_OUTCOMES = ['committed', 'nothing', 'failed', 'blocked'] as const;
export type CompactionOutcome = (typeof COMPACTION_OUTCOMES)[number];
// Hermes' effort ladder (agent/reasoning_effort.py EFFORT_LADDER).
export const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
// Provider model identifiers such as openai/gpt-6.1-terra or vendor/model:free.
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+~-]{0,199}$/u;
// Upstream provider name returned by OpenRouter (for example `Z.AI`, `Google AI Studio`):
// short, no run of digits that could be a phone number.
export const PROVIDER_NAME = /^(?!.*[0-9]{6})[A-Za-z0-9][A-Za-z0-9 ._()/+-]{0,63}$/u;

const MAX_MS = 86_400_000;
// Inactivity, uptime and delivery delays may exceed a day: about 31 years.
const MAX_LONG_MS = 1_000_000_000_000;
const MAX_TOKENS = 1_000_000_000;
const MAX_COUNT = 10_000;
const MAX_COST = 1_000_000;
// Costs are stored as numeric(18,12): sums use integer pico-units, not floats.
const COST_SCALE = 1_000_000_000_000n;

export interface UsageRequest {
  purpose: RequestPurpose;
  duration_ms: number;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cost: number | null;
  model: string | null;
  tool_calls: number | null;
  reasoning: string | null;
  // Offset of the request start from the reception, as measured by the gateway.
  start_ms: number | null;
  // Time to the first streamed chunk from the request start; empty when not streamed.
  ttft_ms: number | null;
  cached_tokens: number | null;
  provider: string | null;
  // Failed attempts before the answer (main requests only; empty when not observable).
  retries: number | null;
  // HTTP status of the provider's last error, when there was one.
  error_status: number | null;
}

export interface CompactionRun {
  reason: CompactionReason;
  start_ms: number | null;
  duration_ms: number;
  tokens_before: number | null;
  tokens_after: number | null;
  outcome: CompactionOutcome;
}

// State of the conversation and of the gateway when the agent turn started.
export interface ResumeState {
  conversation_idle_ms: number | null;
  gateway_idle_ms: number | null;
  gateway_uptime_ms: number;
  agent_reused: boolean | null;
  history_messages: number | null;
}

// Gateway clock offsets from the reception and phase totals (REQ-OPS-013).
export interface PhaseMarks {
  admitted_ms: number | null;
  started_ms: number | null;
  tools_ms: number;
  send_ms: number | null;
  send_attempts: number;
}

// What the trusted gateway observed for one message, plus the broker's decision.
export interface UsageMeasurement {
  // Kind decided by the broker for a webhook reply (ticket); null for Hermes turns.
  broker_kind: 'management' | 'fixed' | 'rejected_command' | null;
  // The message reached TurnRunner._run_conversation_with_approval.
  agent_turn: boolean;
  // A gateway handler replaced a command with a fixed rejection.
  rejected_command: boolean;
  // The gateway answered with the access refusal (stale receipt).
  refused: boolean;
  received_at: number;
  elapsed_ms: number | null;
  requests: UsageRequest[];
  compactions: number;
  context_window: number | null;
  compaction_threshold: number | null;
  send: { outcome: SendOutcome; http_status: number | null; error_code: number | null };
  // Sending instant declared by WhatsApp (ms since the epoch, second precision).
  whatsapp_sent_at: number | null;
  resume: ResumeState | null;
  phases: PhaseMarks;
  compaction_runs: CompactionRun[];
}

export interface ModelRequestRow {
  ordinal: number;
  purpose: RequestPurpose;
  start_ms: number | null;
  duration_ms: number;
  ttft_ms: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cached_tokens: number | null;
  provider: string | null;
  retries: number | null;
  error_status: number | null;
}

export interface CompactionRow extends CompactionRun {
  ordinal: number;
}

export interface UsageRow {
  turn_kind: TurnKind;
  received_at: string;
  replied_at: string | null;
  total_ms: number | null;
  model_ms: number | null;
  model: string | null;
  reasoning_effort: ReasoningEffort | null;
  input_tokens: number | null;
  output_tokens: number | null;
  context_tokens: number | null;
  context_window: number | null;
  context_percent: string | null;
  compaction_threshold_tokens: number | null;
  compactions: number;
  tool_calls: number;
  model_requests: number;
  cost_usd: string | null;
  send_outcome: SendOutcome;
  send_http_status: number | null;
  send_error_code: number | null;
  whatsapp_sent_at: string | null;
  delivery_ms: number | null;
  conversation_idle_ms: number | null;
  gateway_idle_ms: number | null;
  gateway_uptime_ms: number | null;
  agent_reused: boolean | null;
  history_messages: number | null;
  admission_ms: number | null;
  queue_ms: number | null;
  preparation_ms: number | null;
  compaction_ms: number | null;
  request_ms: number | null;
  tool_ms: number | null;
  send_ms: number | null;
  send_attempts: number;
  unattributed_ms: number | null;
  compaction_runs: CompactionRow[];
  model_request_runs: ModelRequestRow[];
}

function fail(): never {
  throw new Error('Invalid usage measurement');
}

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail();
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) fail();
  return value as Record<string, unknown>;
}

function integer(value: unknown, max: number, nullable: boolean): number | null {
  if (value === null && nullable) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) fail();
  return value;
}

function choice<T extends string>(value: unknown, options: readonly T[], nullable: boolean): T | null {
  if (value === null && nullable) return null;
  if (typeof value !== 'string' || !(options as readonly string[]).includes(value)) fail();
  return value as T;
}

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') fail();
  return value;
}

function instant(value: unknown, nullable: boolean): number | null {
  if (value === null && nullable) return null;
  // 2020-01-01 .. 2200-01-01: a wall clock, never a counter.
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1_577_836_800_000 || value > 7_258_118_400_000) fail();
  return value;
}

function cost(value: unknown): bigint | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_COST) fail();
  return BigInt(Math.round(value * 1e12));
}

function request(value: unknown): UsageRequest & { pico: bigint | null } {
  const item = record(value, ['purpose', 'duration_ms', 'prompt_tokens', 'completion_tokens', 'cost', 'model', 'tool_calls', 'reasoning',
    'start_ms', 'ttft_ms', 'cached_tokens', 'provider', 'retries', 'error_status']);
  const model = item.model;
  if (model !== null && (typeof model !== 'string' || !MODEL_ID.test(model))) fail();
  const provider = item.provider;
  if (provider !== null && (typeof provider !== 'string' || !PROVIDER_NAME.test(provider))) fail();
  const status = integer(item.error_status, 599, true);
  if (status !== null && status < 100) fail();
  return {
    purpose: choice(item.purpose, REQUEST_PURPOSES, false) as RequestPurpose,
    duration_ms: integer(item.duration_ms, MAX_MS, false) as number,
    prompt_tokens: integer(item.prompt_tokens, MAX_TOKENS, true),
    completion_tokens: integer(item.completion_tokens, MAX_TOKENS, true),
    cost: item.cost as number | null,
    pico: cost(item.cost),
    model: model as string | null,
    tool_calls: integer(item.tool_calls, MAX_COUNT, true),
    reasoning: choice(item.reasoning, REASONING_EFFORTS, true),
    start_ms: integer(item.start_ms, MAX_MS, true),
    ttft_ms: integer(item.ttft_ms, MAX_MS, true),
    cached_tokens: integer(item.cached_tokens, MAX_TOKENS, true),
    provider: provider as string | null,
    retries: integer(item.retries, MAX_COUNT, true),
    error_status: status,
  };
}

function compactionRun(value: unknown): CompactionRun {
  const item = record(value, ['reason', 'start_ms', 'duration_ms', 'tokens_before', 'tokens_after', 'outcome']);
  return {
    reason: choice(item.reason, COMPACTION_REASONS, false) as CompactionReason,
    start_ms: integer(item.start_ms, MAX_MS, true),
    duration_ms: integer(item.duration_ms, MAX_MS, false) as number,
    tokens_before: integer(item.tokens_before, MAX_TOKENS, true),
    tokens_after: integer(item.tokens_after, MAX_TOKENS, true),
    outcome: choice(item.outcome, COMPACTION_OUTCOMES, false) as CompactionOutcome,
  };
}

function resumeState(value: unknown): ResumeState | null {
  if (value === null) return null;
  const item = record(value, ['conversation_idle_ms', 'gateway_idle_ms', 'gateway_uptime_ms', 'agent_reused', 'history_messages']);
  const reused = item.agent_reused;
  if (reused !== null && typeof reused !== 'boolean') fail();
  return {
    conversation_idle_ms: integer(item.conversation_idle_ms, MAX_LONG_MS, true),
    gateway_idle_ms: integer(item.gateway_idle_ms, MAX_LONG_MS, true),
    gateway_uptime_ms: integer(item.gateway_uptime_ms, MAX_LONG_MS, false) as number,
    agent_reused: reused as boolean | null,
    history_messages: integer(item.history_messages, MAX_TOKENS, true),
  };
}

function phaseMarks(value: unknown): PhaseMarks {
  const item = record(value, ['admitted_ms', 'started_ms', 'tools_ms', 'send_ms', 'send_attempts']);
  return {
    admitted_ms: integer(item.admitted_ms, MAX_MS, true),
    started_ms: integer(item.started_ms, MAX_MS, true),
    tools_ms: integer(item.tools_ms, MAX_MS, false) as number,
    send_ms: integer(item.send_ms, MAX_MS, true),
    send_attempts: integer(item.send_attempts, MAX_COUNT, false) as number,
  };
}

export interface PhaseBreakdown {
  admission_ms: number | null;
  queue_ms: number | null;
  preparation_ms: number | null;
  compaction_ms: number | null;
  request_ms: number | null;
  tool_ms: number | null;
  send_ms: number | null;
  unattributed_ms: number | null;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

// Splits the total response time into disjoint phases (REQ-OPS-013). Waits
// are clock offsets from the reception; compactions, main model requests and
// tools are their own durations (summaries run inside compactions, titles in
// parallel, so neither is a separate phase). Whatever no phase explains is the
// explicit remainder, so that phases and remainder always add up to the total;
// it is negative only if measured phases overlap, such as a send during the turn.
export function phaseBreakdown(input: { agent: boolean; elapsed_ms: number | null; phases: PhaseMarks;
  requests: Pick<UsageRequest, 'purpose' | 'start_ms' | 'duration_ms'>[]; compaction_runs: Pick<CompactionRun, 'start_ms' | 'duration_ms'>[] }): PhaseBreakdown {
  const { agent, phases } = input;
  const main = input.requests.filter((item) => item.purpose === 'main');
  const starts = main.map((item) => item.start_ms).filter((item): item is number => item !== null);
  const first = starts.length > 0 ? Math.min(...starts) : null;
  const started = phases.started_ms;
  const queue = phases.admitted_ms !== null && started !== null ? Math.max(0, started - phases.admitted_ms) : null;
  // From the start of the message's processing to the first model request,
  // without the compactions that ran in between (resume, threshold, hygiene).
  const preparation = agent && started !== null && first !== null
    ? Math.max(0, first - started - sum(input.compaction_runs
      .filter((item) => item.start_ms !== null && item.start_ms >= started && item.start_ms < first).map((item) => item.duration_ms)))
    : null;
  const breakdown: PhaseBreakdown = {
    admission_ms: phases.admitted_ms,
    queue_ms: queue,
    preparation_ms: preparation,
    compaction_ms: agent ? sum(input.compaction_runs.map((item) => item.duration_ms)) : null,
    request_ms: agent ? sum(main.map((item) => item.duration_ms)) : null,
    tool_ms: agent ? phases.tools_ms : null,
    send_ms: phases.send_ms,
    unattributed_ms: null,
  };
  if (input.elapsed_ms !== null) {
    const explained = sum(Object.values(breakdown).filter((item): item is number => item !== null));
    breakdown.unattributed_ms = input.elapsed_ms - explained;
  }
  return breakdown;
}

// The broker's decision wins; then the gateway's own rejections; a model turn
// is `agent`; anything else answered without the model is a fixed reply.
export function classifyTurn(input: Pick<UsageMeasurement, 'broker_kind' | 'agent_turn' | 'rejected_command' | 'refused'>): TurnKind {
  if (input.broker_kind !== null) return input.broker_kind;
  if (input.rejected_command) return 'rejected_command';
  if (input.refused) return 'fixed';
  return input.agent_turn ? 'agent' : 'fixed';
}

// Context as a percentage of the model window, two decimals; empty when either is unknown.
export function contextPercent(context: number | null, window: number | null): string | null {
  if (context === null || window === null || window <= 0) return null;
  const hundredths = (BigInt(context) * 10_000n + BigInt(window) / 2n) / BigInt(window);
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
}

function formatCost(pico: bigint): string {
  return `${pico / COST_SCALE}.${String(pico % COST_SCALE).padStart(12, '0')}`;
}

// Sum of a value over requests, empty if any request did not report it: a
// partial sum would be an estimate (REQ-OPS-011).
function total(values: (number | null)[]): number | null {
  if (values.length === 0 || values.some((value) => value === null)) return null;
  return (values as number[]).reduce((sum, value) => sum + value, 0);
}

export function buildUsageEvent(input: unknown): UsageRow {
  const data = record(input, ['broker_kind', 'agent_turn', 'rejected_command', 'refused', 'received_at', 'elapsed_ms',
    'requests', 'compactions', 'context_window', 'compaction_threshold', 'send', 'whatsapp_sent_at', 'resume', 'phases',
    'compaction_runs']);
  const brokerKind = choice(data.broker_kind, ['management', 'fixed', 'rejected_command'] as const, true);
  const kind = classifyTurn({ broker_kind: brokerKind, agent_turn: flag(data.agent_turn),
    rejected_command: flag(data.rejected_command), refused: flag(data.refused) });
  const received = instant(data.received_at, false) as number;
  const elapsed = integer(data.elapsed_ms, MAX_MS, true);
  if (!Array.isArray(data.requests) || data.requests.length > MAX_COUNT) fail();
  const requests = data.requests.map(request);
  const send = record(data.send, ['outcome', 'http_status', 'error_code']);
  const outcome = choice(send.outcome, SEND_OUTCOMES, false) as SendOutcome;
  const status = integer(send.http_status, 599, true);
  const code = integer(send.error_code, 9_999_999, true);
  // Status and code only describe a refused send; a refusal has a status.
  if (outcome === 'refused' ? status === null || status < 100 : status !== null || code !== null) fail();
  if ((outcome === 'none') !== (elapsed === null)) fail();
  const compactions = integer(data.compactions, MAX_COUNT, false) as number;
  const window = integer(data.context_window, MAX_TOKENS, true);
  const threshold = integer(data.compaction_threshold, MAX_TOKENS, true);
  if (window === 0 || threshold === 0) fail();
  // Only a model turn has model requests, compactions and a context window.
  if (kind !== 'agent' && (requests.length > 0 || compactions > 0 || window !== null || threshold !== null)) fail();
  const sentAt = instant(data.whatsapp_sent_at, true);
  if (sentAt !== null && Math.abs(received - sentAt) > MAX_LONG_MS) fail();
  const resume = resumeState(data.resume);
  const phases = phaseMarks(data.phases);
  if (!Array.isArray(data.compaction_runs) || data.compaction_runs.length > MAX_COUNT) fail();
  const runs = data.compaction_runs.map(compactionRun);
  // Resume state, compaction runs and tools belong to a model turn only.
  if (kind !== 'agent' && (resume !== null || runs.length > 0 || phases.tools_ms > 0)) fail();
  if (phases.send_ms === null ? phases.send_attempts > 0 : phases.send_attempts === 0) fail();
  const breakdown = phaseBreakdown({ agent: kind === 'agent', elapsed_ms: elapsed, phases, requests, compaction_runs: runs });

  const main = requests.filter((item) => item.purpose === 'main');
  const timed = requests.filter((item) => item.purpose === 'main' || item.purpose === 'compression');
  const last = main.at(-1);
  const context = last?.prompt_tokens ?? null;
  const costs = requests.map((item) => item.pico);
  return {
    turn_kind: kind,
    received_at: new Date(received).toISOString(),
    replied_at: elapsed === null ? null : new Date(received + elapsed).toISOString(),
    total_ms: elapsed,
    model_ms: total(timed.map((item) => item.duration_ms)),
    model: last?.model ?? null,
    reasoning_effort: (last?.reasoning ?? null) as ReasoningEffort | null,
    input_tokens: total(requests.map((item) => item.prompt_tokens)),
    output_tokens: total(requests.map((item) => item.completion_tokens)),
    context_tokens: context,
    context_window: window,
    context_percent: contextPercent(context, window),
    compaction_threshold_tokens: threshold,
    compactions,
    tool_calls: main.reduce((sum, item) => sum + (item.tool_calls ?? 0), 0),
    model_requests: requests.length,
    cost_usd: costs.length === 0 || costs.some((item) => item === null)
      ? null : formatCost((costs as bigint[]).reduce((sum, item) => sum + item, 0n)),
    send_outcome: outcome,
    send_http_status: status,
    send_error_code: code,
    whatsapp_sent_at: sentAt === null ? null : new Date(sentAt).toISOString(),
    // WhatsApp declares whole seconds: a delay below one second may be negative.
    delivery_ms: sentAt === null ? null : received - sentAt,
    conversation_idle_ms: resume?.conversation_idle_ms ?? null,
    gateway_idle_ms: resume?.gateway_idle_ms ?? null,
    gateway_uptime_ms: resume?.gateway_uptime_ms ?? null,
    agent_reused: resume?.agent_reused ?? null,
    history_messages: resume?.history_messages ?? null,
    ...breakdown,
    send_attempts: phases.send_attempts,
    compaction_runs: runs.map((item, index) => ({ ordinal: index + 1, ...item })),
    model_request_runs: requests.map((item, index) => ({
      ordinal: index + 1, purpose: item.purpose, start_ms: item.start_ms, duration_ms: item.duration_ms, ttft_ms: item.ttft_ms,
      input_tokens: item.prompt_tokens, output_tokens: item.completion_tokens, cached_tokens: item.cached_tokens,
      provider: item.provider, retries: item.retries, error_status: item.error_status,
    })),
  };
}
