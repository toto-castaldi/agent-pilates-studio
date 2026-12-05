import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildUsageEvent, classifyTurn, contextPercent, phaseBreakdown, type CompactionRun, type UsageMeasurement, type UsageRequest } from '../src/usage-event.js';

const RECEIVED = Date.UTC(2026, 10, 26, 9, 0, 0, 0);
const main = (extra: Partial<UsageRequest> = {}): UsageRequest => ({
  purpose: 'main', duration_ms: 400, prompt_tokens: 1_000, completion_tokens: 20, cost: 0.000125,
  model: 'synthetic/usage-model', tool_calls: 0, reasoning: 'medium', start_ms: 200, ttft_ms: 150, cached_tokens: 0,
  provider: 'Synthetic', retries: 0, error_status: null, ...extra,
});
const compaction = (extra: Partial<CompactionRun> = {}): CompactionRun => ({
  reason: 'resume', start_ms: 150, duration_ms: 300, tokens_before: 90_000, tokens_after: 4_000, outcome: 'committed', ...extra,
});
const PHASES = { admitted_ms: 40, started_ms: 60, tools_ms: 0, send_ms: 200, send_attempts: 1 };
const RESUME = { conversation_idle_ms: 18_000_000, gateway_idle_ms: 17_000_000, gateway_uptime_ms: 90_000_000, agent_reused: false, history_messages: 12 };
const turn = (extra: Partial<UsageMeasurement> = {}): UsageMeasurement => ({
  broker_kind: null, agent_turn: true, rejected_command: false, refused: false, received_at: RECEIVED, elapsed_ms: 1_234,
  requests: [main()], compactions: 0, context_window: 200_000, compaction_threshold: 80_000,
  send: { outcome: 'sent', http_status: null, error_code: null }, whatsapp_sent_at: RECEIVED - 1_000, resume: RESUME,
  phases: PHASES, compaction_runs: [], ...extra,
});
const fixed = (extra: Partial<UsageMeasurement> = {}): UsageMeasurement => turn({
  agent_turn: false, requests: [], context_window: null, compaction_threshold: null, resume: null, whatsapp_sent_at: null, ...extra,
});
const BASE_COLUMNS = ['turn_kind', 'received_at', 'replied_at', 'total_ms', 'model_ms', 'model', 'reasoning_effort', 'input_tokens',
  'output_tokens', 'context_tokens', 'context_window', 'context_percent', 'compaction_threshold_tokens', 'compactions', 'tool_calls',
  'model_requests', 'cost_usd', 'send_outcome', 'send_http_status', 'send_error_code'];
const pick = (row: object, keys: string[]) => Object.fromEntries(keys.map((key) => [key, (row as Record<string, unknown>)[key]]));
const PHASE_KEYS = ['admission_ms', 'queue_ms', 'preparation_ms', 'compaction_ms', 'request_ms', 'tool_ms', 'send_ms', 'unattributed_ms'];

test('usage metrics: turn classification follows broker, gateway rejection, refusal and model turn', () => {
  const base = { broker_kind: null, agent_turn: false, rejected_command: false, refused: false } as const;
  assert.equal(classifyTurn({ ...base, agent_turn: true }), 'agent');
  assert.equal(classifyTurn(base), 'fixed');
  assert.equal(classifyTurn({ ...base, refused: true, agent_turn: true }), 'fixed');
  assert.equal(classifyTurn({ ...base, rejected_command: true }), 'rejected_command');
  assert.equal(classifyTurn({ ...base, rejected_command: true, refused: true }), 'rejected_command');
  for (const kind of ['management', 'fixed', 'rejected_command'] as const) {
    assert.equal(classifyTurn({ ...base, broker_kind: kind, agent_turn: true }), kind);
  }
});

test('usage metrics: context percentage of the window, rounded to two decimals', () => {
  assert.equal(contextPercent(80_000, 200_000), '40.00');
  assert.equal(contextPercent(4_861, 200_000), '2.43');
  assert.equal(contextPercent(1, 3), '33.33');
  assert.equal(contextPercent(2, 3), '66.67');
  assert.equal(contextPercent(250_000, 200_000), '125.00');
  assert.equal(contextPercent(0, 200_000), '0.00');
  assert.equal(contextPercent(null, 200_000), null);
  assert.equal(contextPercent(1_000, null), null);
  assert.equal(contextPercent(1_000, 0), null);
});

test('usage metrics: times, tokens, cost and context of an agent turn with tools, compaction and title', () => {
  const row = buildUsageEvent(turn({
    elapsed_ms: 2_500, compactions: 2,
    requests: [
      { ...main({ purpose: 'compression', duration_ms: 300, prompt_tokens: 50_000, completion_tokens: 500, cost: 0.01, model: 'synthetic/aux', tool_calls: null, reasoning: 'none' }) },
      main({ duration_ms: 700, prompt_tokens: 9_000, completion_tokens: 30, cost: 0.002, tool_calls: 2 }),
      main({ duration_ms: 500, prompt_tokens: 9_500, completion_tokens: 40, cost: 0.0025, tool_calls: 1, model: 'synthetic/served', reasoning: 'high' }),
      // Generated after the reply: in tokens and cost, never in the model time.
      main({ purpose: 'title', duration_ms: 9_000, prompt_tokens: 200, completion_tokens: 8, cost: 0.0000001, tool_calls: null, reasoning: 'none' }),
    ],
  }));
  assert.deepEqual(pick(row, BASE_COLUMNS), {
    turn_kind: 'agent', received_at: '2026-11-26T09:00:00.000Z', replied_at: '2026-11-26T09:00:02.500Z', total_ms: 2_500,
    model_ms: 1_500, model: 'synthetic/served', reasoning_effort: 'high', input_tokens: 68_700, output_tokens: 578,
    context_tokens: 9_500, context_window: 200_000, context_percent: '4.75', compaction_threshold_tokens: 80_000,
    compactions: 2, tool_calls: 3, model_requests: 4, cost_usd: '0.014500100000',
    send_outcome: 'sent', send_http_status: null, send_error_code: null,
  });
});

test('usage metrics: values the provider does not return stay empty, without estimates', () => {
  const row = buildUsageEvent(turn({
    context_window: null,
    requests: [main({ cost: null }), main({ prompt_tokens: null, completion_tokens: null, model: null, reasoning: null })],
  }));
  assert.equal(row.cost_usd, null);
  assert.equal(row.input_tokens, null);
  assert.equal(row.output_tokens, null);
  assert.equal(row.context_tokens, null);
  assert.equal(row.context_percent, null);
  assert.equal(row.model, null);
  assert.equal(row.reasoning_effort, null);
  assert.equal(row.model_ms, 800);
  // A model turn whose request failed before any response: no model data.
  const failed = buildUsageEvent(turn({ requests: [], send: { outcome: 'none', http_status: null, error_code: null }, elapsed_ms: null }));
  assert.equal(failed.model_ms, null);
  assert.equal(failed.cost_usd, null);
  assert.equal(failed.replied_at, null);
  assert.equal(failed.total_ms, null);
  assert.equal(failed.model_requests, 0);
});

test('usage metrics: fixed, management and rejected replies, send outcomes', () => {
  const refused = buildUsageEvent(fixed({ broker_kind: 'fixed', elapsed_ms: 90, send: { outcome: 'refused', http_status: 400, error_code: 131030 } }));
  assert.equal(refused.turn_kind, 'fixed');
  assert.equal(refused.model_ms, null);
  assert.equal(refused.input_tokens, null);
  assert.equal(refused.tool_calls, 0);
  assert.equal(refused.model_requests, 0);
  assert.deepEqual([refused.send_outcome, refused.send_http_status, refused.send_error_code], ['refused', 400, 131030]);
  assert.equal(buildUsageEvent(fixed({ broker_kind: 'management' })).turn_kind, 'management');
  assert.equal(buildUsageEvent(fixed({ rejected_command: true, send: { outcome: 'network', http_status: null, error_code: null } })).send_outcome, 'network');
  const silent = buildUsageEvent(fixed({ elapsed_ms: null, send: { outcome: 'none', http_status: null, error_code: null } }));
  assert.equal(silent.replied_at, null);
  assert.equal(buildUsageEvent(fixed({ send: { outcome: 'refused', http_status: 500, error_code: null } })).send_error_code, null);
});

test('usage metrics: malformed or impossible measurements are rejected', () => {
  const invalid: unknown[] = [
    null, [], 'turn', { ...turn(), extra: 1 }, { ...turn(), requests: undefined },
    turn({ received_at: 12 }), turn({ received_at: RECEIVED + 0.5 }), turn({ elapsed_ms: -1 }), turn({ elapsed_ms: 1e12 }),
    turn({ broker_kind: 'agent' as never }), turn({ agent_turn: 'yes' as never }),
    turn({ requests: [main({ purpose: 'tool' as never })] }), turn({ requests: [main({ prompt_tokens: -3 })] }),
    turn({ requests: [main({ prompt_tokens: 1.5 })] }), turn({ requests: [main({ cost: Number.NaN })] }),
    turn({ requests: [main({ cost: -0.01 })] }), turn({ requests: [main({ reasoning: 'turbo' })] }),
    turn({ requests: [main({ model: 'testo libero con spazi' })] }), turn({ requests: [main({ model: '' })] }),
    turn({ requests: [{ ...main(), text: 'x' } as never] }),
    turn({ send: { outcome: 'refused', http_status: null, error_code: 131030 } }),
    turn({ send: { outcome: 'sent', http_status: 200, error_code: null } }),
    turn({ send: { outcome: 'sent', http_status: null, error_code: 5 } }),
    turn({ send: { outcome: 'refused', http_status: 400, error_code: 155555501 } }),
    turn({ send: { outcome: 'none', http_status: null, error_code: null } }),
    turn({ send: { outcome: 'delivered' as never, http_status: null, error_code: null } }),
    turn({ context_window: 0 }), turn({ compaction_threshold: 0 }),
    fixed({ requests: [main()] }), fixed({ compactions: 1 }), fixed({ context_window: 1 }),
    fixed({ broker_kind: 'management', agent_turn: true, requests: [main()] }),
  ];
  for (const item of invalid) assert.throws(() => buildUsageEvent(item), /Invalid usage measurement/u, JSON.stringify(item));
});

test('response-time diagnosis: phases and explicit remainder add up to the total (REQ-OPS-013)', () => {
  // Reception 0; admitted 40; processing starts 60; resume compaction 150-450;
  // first request 500-1700 (two retries), tools 300 ms, second request 2100-2600;
  // title in parallel; reply sent 2700-2900.
  const row = buildUsageEvent(turn({
    elapsed_ms: 2_900, compactions: 1,
    phases: { admitted_ms: 40, started_ms: 60, tools_ms: 300, send_ms: 200, send_attempts: 2 },
    compaction_runs: [compaction()],
    requests: [
      main({ purpose: 'compression', start_ms: 160, duration_ms: 280, retries: null, ttft_ms: null }),
      main({ start_ms: 500, duration_ms: 1_200, ttft_ms: 1_100, retries: 2, error_status: 503, cached_tokens: null }),
      main({ purpose: 'title', start_ms: 1_800, duration_ms: 2_000, retries: null, ttft_ms: null, provider: null }),
      main({ start_ms: 2_100, duration_ms: 500, ttft_ms: 120, cached_tokens: 900 }),
    ],
  }));
  assert.deepEqual(pick(row, PHASE_KEYS), {
    admission_ms: 40, queue_ms: 20, preparation_ms: 140, compaction_ms: 300, request_ms: 1_700, tool_ms: 300, send_ms: 200,
    unattributed_ms: 200,
  });
  assert.equal(PHASE_KEYS.reduce((total, key) => total + Number((row as unknown as Record<string, number>)[key]), 0), row.total_ms);
  assert.equal(row.send_attempts, 2);
  assert.deepEqual(row.compaction_runs, [{ ordinal: 1, reason: 'resume', start_ms: 150, duration_ms: 300, tokens_before: 90_000, tokens_after: 4_000, outcome: 'committed' }]);
  assert.deepEqual(row.model_request_runs.map((item) => [item.ordinal, item.purpose, item.start_ms, item.duration_ms, item.ttft_ms, item.cached_tokens, item.retries, item.error_status]), [
    [1, 'compression', 160, 280, null, 0, null, null], [2, 'main', 500, 1_200, 1_100, null, 2, 503],
    [3, 'title', 1_800, 2_000, null, 0, null, null], [4, 'main', 2_100, 500, 120, 900, 0, null],
  ]);
  assert.deepEqual(row.model_request_runs[0], { ordinal: 1, purpose: 'compression', start_ms: 160, duration_ms: 280, ttft_ms: null,
    input_tokens: 1_000, output_tokens: 20, cached_tokens: 0, provider: 'Synthetic', retries: null, error_status: null });
  // Delivery and resume state.
  assert.deepEqual(pick(row, ['whatsapp_sent_at', 'delivery_ms', 'conversation_idle_ms', 'gateway_idle_ms', 'gateway_uptime_ms', 'agent_reused', 'history_messages']), {
    whatsapp_sent_at: '2026-11-26T08:59:59.000Z', delivery_ms: 1_000, conversation_idle_ms: 18_000_000, gateway_idle_ms: 17_000_000,
    gateway_uptime_ms: 90_000_000, agent_reused: false, history_messages: 12,
  });
  // Second-precision WhatsApp instants may be after the reception.
  assert.equal(buildUsageEvent(turn({ whatsapp_sent_at: RECEIVED + 400 })).delivery_ms, -400);
});

test('response-time diagnosis: phase policy on any measurement keeps the sum and never invents phases', () => {
  let seed = 7;
  const next = (max: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed % max; };
  for (let index = 0; index < 500; index++) {
    const agent = next(2) === 0;
    const requests = agent ? Array.from({ length: next(4) }, () => ({ purpose: (['main', 'compression', 'title'] as const)[next(3)],
      start_ms: next(5) === 0 ? null : next(60_000), duration_ms: next(30_000) })) : [];
    const runs = agent ? Array.from({ length: next(3) }, () => ({ start_ms: next(4) === 0 ? null : next(60_000), duration_ms: next(20_000) })) : [];
    const phases = { admitted_ms: next(3) === 0 ? null : next(2_000), started_ms: next(3) === 0 ? null : 2_000 + next(5_000),
      tools_ms: agent ? next(10_000) : 0, send_ms: next(3) === 0 ? null : next(3_000), send_attempts: 1 };
    const elapsed = next(4) === 0 ? null : next(120_000);
    const result = phaseBreakdown({ agent, elapsed_ms: elapsed, phases, requests, compaction_runs: runs });
    const parts = Object.entries(result).filter(([key]) => key !== 'unattributed_ms').map(([, value]) => value)
      .filter((value): value is number => value !== null);
    if (elapsed === null) assert.equal(result.unattributed_ms, null);
    else assert.equal(parts.reduce((total, value) => total + value, 0) + (result.unattributed_ms as number), elapsed);
    assert.ok(parts.every((value) => value >= 0));
    if (!agent) assert.deepEqual([result.preparation_ms, result.compaction_ms, result.request_ms, result.tool_ms], [null, null, null, null]);
    if (!requests.some((item) => item.purpose === 'main' && item.start_ms !== null)) assert.equal(result.preparation_ms, null);
  }
});

test('response-time diagnosis: replies without the model have only admission, wait and send', () => {
  const row = buildUsageEvent(fixed({ broker_kind: 'management', elapsed_ms: 300,
    phases: { admitted_ms: 120, started_ms: null, tools_ms: 0, send_ms: 150, send_attempts: 1 } }));
  assert.deepEqual(pick(row, PHASE_KEYS), {
    admission_ms: 120, queue_ms: null, preparation_ms: null, compaction_ms: null, request_ms: null, tool_ms: null, send_ms: 150, unattributed_ms: 30,
  });
  assert.deepEqual(pick(row, ['whatsapp_sent_at', 'delivery_ms', 'conversation_idle_ms', 'gateway_uptime_ms', 'agent_reused']),
    { whatsapp_sent_at: null, delivery_ms: null, conversation_idle_ms: null, gateway_uptime_ms: null, agent_reused: null });
  assert.deepEqual([row.compaction_runs, row.model_request_runs], [[], []]);
  // No reply: no remainder, no send.
  const silent = buildUsageEvent(fixed({ elapsed_ms: null, send: { outcome: 'none', http_status: null, error_code: null },
    phases: { admitted_ms: 10, started_ms: 20, tools_ms: 0, send_ms: null, send_attempts: 0 } }));
  assert.deepEqual([silent.unattributed_ms, silent.send_ms, silent.send_attempts, silent.queue_ms], [null, null, 0, 10]);
});

test('response-time diagnosis: malformed diagnosis data are rejected', () => {
  const invalid: unknown[] = [
    { ...turn(), phases: undefined }, { ...turn(), resume: undefined }, { ...turn(), compaction_runs: undefined },
    turn({ whatsapp_sent_at: 1_700 }), turn({ whatsapp_sent_at: RECEIVED + 0.5 }),
    turn({ requests: [main({ provider: 'Fornitore 15555550102' })] }), turn({ requests: [main({ provider: 'testo\nlibero' })] }),
    turn({ requests: [main({ error_status: 42 })] }), turn({ requests: [main({ retries: -1 })] }), turn({ requests: [main({ ttft_ms: 1.5 })] }),
    turn({ requests: [main({ cached_tokens: -1 })] }), turn({ requests: [{ ...main(), error: 'timeout' } as never] }),
    turn({ compaction_runs: [compaction({ reason: 'idle' as never })] }), turn({ compaction_runs: [compaction({ outcome: 'ok' as never })] }),
    turn({ compaction_runs: [{ ...compaction(), summary: 'x' } as never] }), turn({ compaction_runs: [compaction({ duration_ms: -1 })] }),
    turn({ resume: { ...RESUME, agent_reused: 'yes' as never } }), turn({ resume: { ...RESUME, gateway_uptime_ms: null as never } }),
    turn({ resume: { ...RESUME, conversation_idle_ms: 2e12 } }), turn({ resume: { ...RESUME, phone: '15555550102' } as never }),
    turn({ phases: { ...PHASES, send_attempts: 0 } }), turn({ phases: { ...PHASES, send_ms: null } }),
    turn({ phases: { ...PHASES, tools_ms: null as never } }), turn({ phases: { ...PHASES, started_ms: -5 } }),
    fixed({ resume: RESUME }), fixed({ compaction_runs: [compaction()] }), fixed({ phases: { ...PHASES, tools_ms: 5 } }),
  ];
  for (const item of invalid) assert.throws(() => buildUsageEvent(item), /Invalid usage measurement/u, JSON.stringify(item));
});
