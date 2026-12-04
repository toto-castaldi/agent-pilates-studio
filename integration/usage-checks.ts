import assert from 'node:assert/strict';
import type { Client } from 'pg';
import { fixedUsageEvent, resumedUsageEvent } from './usage-fixtures.js';

const DIAGNOSIS_TABLES = ['studio_private.usage_compactions', 'studio_private.usage_model_requests'];

// TEC-060 (REQ-OPS-013) on real PostgreSQL: the diagnosis columns and the
// per-compaction and per-request rows are written only through the broker's
// function, never rewritten or deleted, unreachable by the agent, and dumped.
// `legacyId` is an event written before the migration, without diagnosis.
export async function checkUsageDiagnosis(migrator: Client, broker: Client, agent: Client, legacyId: string, dump: () => string): Promise<void> {
  const legacy = (await migrator.query('SELECT send_attempts, unattributed_ms, admission_ms, total_ms FROM studio_private.usage_events WHERE id = $1', [legacyId])).rows[0];
  assert.deepEqual(legacy, { send_attempts: null, unattributed_ms: null, admission_ms: null, total_ms: 250 });
  const record = (event: object, teacher: string | null = null) =>
    broker.query('SELECT studio_private.record_usage_event($1, $2::jsonb) AS id', [teacher, JSON.stringify(event)]);
  const id = String((await record(resumedUsageEvent('2026-12-04T09:00:00.000Z'))).rows[0].id);
  await record(fixedUsageEvent('2026-12-04T09:01:00.000Z', 120));
  assert.deepEqual((await migrator.query(`SELECT whatsapp_sent_at, delivery_ms, conversation_idle_ms, agent_reused, history_messages, admission_ms,
    queue_ms, preparation_ms, compaction_ms, request_ms, tool_ms, send_ms, send_attempts, unattributed_ms FROM studio_private.usage_events WHERE id = $1`, [id])).rows[0], {
    whatsapp_sent_at: new Date('2026-12-04T08:59:58.000Z'), delivery_ms: '2000', conversation_idle_ms: '18000000', agent_reused: false,
    history_messages: 24, admission_ms: 50, queue_ms: 20, preparation_ms: 400, compaction_ms: 4_000, request_ms: 4_000, tool_ms: 0,
    send_ms: 300, send_attempts: 1, unattributed_ms: 230,
  });
  assert.deepEqual((await migrator.query('SELECT ordinal, reason, start_ms, duration_ms, tokens_before, tokens_after, outcome FROM studio_private.usage_compactions WHERE event_id = $1', [id])).rows,
    [{ ordinal: 1, reason: 'resume', start_ms: 300, duration_ms: 4_000, tokens_before: '55000', tokens_after: '5000', outcome: 'committed' }]);
  assert.deepEqual((await migrator.query('SELECT ordinal, purpose, ttft_ms, cached_tokens, provider, retries, error_status FROM studio_private.usage_model_requests WHERE event_id = $1 ORDER BY ordinal', [id])).rows, [
    { ordinal: 1, purpose: 'compression', ttft_ms: null, cached_tokens: '0', provider: 'Synthetic', retries: null, error_status: null },
    { ordinal: 2, purpose: 'main', ttft_ms: 3_800, cached_tokens: '0', provider: 'Synthetic', retries: 1, error_status: 503 },
  ]);

  // Malformed or identifying values are refused as a whole: no partial event.
  const before = Number((await migrator.query('SELECT count(*) FROM studio_private.usage_events')).rows[0].count);
  const resumed = resumedUsageEvent('2026-12-04T10:00:00.000Z');
  const [run] = resumed.compaction_runs as Record<string, unknown>[];
  const [, request] = resumed.model_request_runs as Record<string, unknown>[];
  for (const forged of [
    { ...resumed, compaction_runs: [{ ...run, summary: 'testo' }] }, { ...resumed, compaction_runs: [{ ...run, reason: 'idle' }] },
    { ...resumed, compaction_runs: [{ ...run, outcome: 'ok' }] }, { ...resumed, compaction_runs: ['x'] }, { ...resumed, compaction_runs: {} },
    { ...resumed, model_request_runs: [{ ...request, provider: 'Fornitore 15555550102' }] },
    { ...resumed, model_request_runs: [{ ...request, error: 'messaggio libero' }] }, { ...resumed, model_request_runs: [{ ...request, error_status: 42 }] },
    { ...resumed, model_request_runs: [request, request] }, { ...resumed, delivery_ms: 1_999 }, { ...resumed, phone: '15555550102' },
    { ...resumed, send_attempts: 0 }, { ...resumed, unattributed_ms: null }, fixedUsageEvent('2026-12-04T10:00:00.000Z', 120, { conversation_idle_ms: 1 }),
    fixedUsageEvent('2026-12-04T10:00:00.000Z', 120, { send_attempts: null, admission_ms: null, send_ms: null, unattributed_ms: null }),
  ]) {
    await assert.rejects(record(forged), JSON.stringify(forged).slice(0, 200));
  }
  assert.equal(Number((await migrator.query('SELECT count(*) FROM studio_private.usage_events')).rows[0].count), before);

  for (const table of DIAGNOSIS_TABLES) {
    for (const statement of [`UPDATE ${table} SET duration_ms = 1`, `DELETE FROM ${table}`, `TRUNCATE ${table}`]) {
      await assert.rejects(migrator.query(statement), (error: { code?: string }) => error.code === '42501', statement);
    }
    for (const client of [agent, broker]) {
      for (const statement of [`SELECT * FROM ${table}`, `INSERT INTO ${table} (event_id, ordinal) VALUES (${id}, 9)`, `DELETE FROM ${table}`]) {
        await assert.rejects(client.query(statement), (error: { code?: string }) => error.code === '42501', statement);
      }
    }
    const privileges = (await migrator.query(`SELECT has_table_privilege('studio_agent', $1, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS agent,
      has_table_privilege('studio_broker', $1, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS broker,
      has_table_privilege('studio_grafana', $1, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS grafana`, [table])).rows[0];
    assert.deepEqual(privileges, { agent: false, broker: false, grafana: false }, table);
  }
  await assert.rejects(migrator.query('DELETE FROM studio_private.usage_events WHERE id = $1', [id]), { code: '42501' });
  assert.deepEqual((await migrator.query(`SELECT has_function_privilege('studio_agent', 'studio_private.record_usage_event(bigint, jsonb)', 'EXECUTE') AS agent,
    has_function_privilege('studio_broker', 'studio_private.record_usage_event(bigint, jsonb)', 'EXECUTE') AS broker,
    has_function_privilege('studio_grafana', 'studio_private.record_usage_event(bigint, jsonb)', 'EXECUTE') AS grafana`)).rows[0],
  { agent: false, broker: true, grafana: false });

  // The backup dump (same options as scripts/backup.sh) contains the rows.
  const text = dump();
  for (const table of DIAGNOSIS_TABLES) assert.match(text, new RegExp(`^COPY ${table.replace('.', '\\.')} \\(`, 'm'), table);
  assert.match(text, /^\d+\t2\tmain\t4700\t4000\t3800\t6000\t100\t0\tSynthetic\t1\t503$/m);
  assert.match(text, /^\d+\t1\tresume\t300\t4000\t55000\t5000\tcommitted$/m);
}
