// Synthetic rows for record_usage_event (TEC-052, TEC-060): the shape the
// broker writes after the pure policy of src/usage-event.ts.

export const LEGACY_USAGE_KEYS = ['turn_kind', 'received_at', 'replied_at', 'total_ms', 'model_ms', 'model', 'reasoning_effort',
  'input_tokens', 'output_tokens', 'context_tokens', 'context_window', 'context_percent', 'compaction_threshold_tokens', 'compactions',
  'tool_calls', 'model_requests', 'cost_usd', 'send_outcome', 'send_http_status', 'send_error_code'] as const;

type Row = Record<string, unknown>;

// A reply without the model: admission and send only.
export function fixedUsageEvent(receivedAt: string, totalMs: number, extra: Row = {}): Row {
  const received = Date.parse(receivedAt);
  return {
    turn_kind: 'fixed', received_at: receivedAt, replied_at: new Date(received + totalMs).toISOString(), total_ms: totalMs,
    model_ms: null, model: null, reasoning_effort: null, input_tokens: null, output_tokens: null, context_tokens: null,
    context_window: null, context_percent: null, compaction_threshold_tokens: null, compactions: 0, tool_calls: 0, model_requests: 0,
    cost_usd: null, send_outcome: 'sent', send_http_status: null, send_error_code: null,
    whatsapp_sent_at: null, delivery_ms: null, conversation_idle_ms: null, gateway_idle_ms: null, gateway_uptime_ms: null,
    agent_reused: null, history_messages: null, admission_ms: Math.min(10, totalMs), queue_ms: null, preparation_ms: null,
    compaction_ms: null, request_ms: null, tool_ms: null, send_ms: 0, send_attempts: 1, unattributed_ms: totalMs - Math.min(10, totalMs),
    compaction_runs: [], model_request_runs: [], ...extra,
  };
}

// A first turn after inactivity: resume compaction, one retried main request.
export function resumedUsageEvent(receivedAt: string, extra: Row = {}): Row {
  const received = Date.parse(receivedAt);
  return {
    turn_kind: 'agent', received_at: receivedAt, replied_at: new Date(received + 9_000).toISOString(), total_ms: 9_000, model_ms: 7_500,
    model: 'openai/synthetic-a', reasoning_effort: 'high', input_tokens: 61_000, output_tokens: 600, context_tokens: 6_000,
    context_window: 200_000, context_percent: '3.00', compaction_threshold_tokens: 80_000, compactions: 1, tool_calls: 0,
    model_requests: 2, cost_usd: '0.002000000000', send_outcome: 'sent', send_http_status: null, send_error_code: null,
    whatsapp_sent_at: new Date(received - 2_000).toISOString(), delivery_ms: 2_000, conversation_idle_ms: 18_000_000,
    gateway_idle_ms: 17_000_000, gateway_uptime_ms: 90_000_000, agent_reused: false, history_messages: 24,
    admission_ms: 50, queue_ms: 20, preparation_ms: 400, compaction_ms: 4_000, request_ms: 4_000, tool_ms: 0, send_ms: 300,
    send_attempts: 1, unattributed_ms: 230,
    compaction_runs: [{ ordinal: 1, reason: 'resume', start_ms: 300, duration_ms: 4_000, tokens_before: 55_000, tokens_after: 5_000, outcome: 'committed' }],
    model_request_runs: [
      { ordinal: 1, purpose: 'compression', start_ms: 350, duration_ms: 3_500, ttft_ms: null, input_tokens: 55_000, output_tokens: 500,
        cached_tokens: 0, provider: 'Synthetic', retries: null, error_status: null },
      { ordinal: 2, purpose: 'main', start_ms: 4_700, duration_ms: 4_000, ttft_ms: 3_800, input_tokens: 6_000, output_tokens: 100,
        cached_tokens: 0, provider: 'Synthetic', retries: 1, error_status: 503 },
    ],
    ...extra,
  };
}

// The event as written before TEC-060, without the diagnosis.
export function legacyUsageEvent(receivedAt: string, totalMs: number): Row {
  const event = fixedUsageEvent(receivedAt, totalMs);
  return Object.fromEntries(LEGACY_USAGE_KEYS.map((key) => [key, event[key]]));
}
