BEGIN;

-- TEC-060 (REQ-OPS-013): data to explain a slow response, in particular the
-- first one after inactivity. Same protection as the usage events: only
-- numbers, enumerations, instants and the upstream provider name, written by
-- the broker through record_usage_event, never readable by the agent, never
-- rewritten or deleted. Events recorded before this migration have no
-- diagnosis (send_attempts IS NULL).
ALTER TABLE studio_private.usage_events
  -- Sending instant declared by WhatsApp (whole seconds) and reception delay.
  ADD COLUMN whatsapp_sent_at timestamptz CHECK (whatsapp_sent_at > timestamptz '2020-01-01 00:00:00+00' AND whatsapp_sent_at < timestamptz '2200-01-01 00:00:00+00'),
  ADD COLUMN delivery_ms bigint CHECK (delivery_ms BETWEEN -1000000000000 AND 1000000000000),
  -- State when the agent turn started.
  ADD COLUMN conversation_idle_ms bigint CHECK (conversation_idle_ms BETWEEN 0 AND 1000000000000),
  ADD COLUMN gateway_idle_ms bigint CHECK (gateway_idle_ms BETWEEN 0 AND 1000000000000),
  ADD COLUMN gateway_uptime_ms bigint CHECK (gateway_uptime_ms BETWEEN 0 AND 1000000000000),
  ADD COLUMN agent_reused boolean,
  ADD COLUMN history_messages integer CHECK (history_messages >= 0),
  -- Disjoint phases of total_ms; the remainder is explicit and may be negative
  -- only when measured phases overlap.
  ADD COLUMN admission_ms integer CHECK (admission_ms BETWEEN 0 AND 86400000),
  ADD COLUMN queue_ms integer CHECK (queue_ms BETWEEN 0 AND 86400000),
  ADD COLUMN preparation_ms integer CHECK (preparation_ms BETWEEN 0 AND 86400000),
  ADD COLUMN compaction_ms integer CHECK (compaction_ms BETWEEN 0 AND 864000000),
  ADD COLUMN request_ms integer CHECK (request_ms BETWEEN 0 AND 864000000),
  ADD COLUMN tool_ms integer CHECK (tool_ms BETWEEN 0 AND 86400000),
  ADD COLUMN send_ms integer CHECK (send_ms BETWEEN 0 AND 86400000),
  ADD COLUMN send_attempts integer CHECK (send_attempts BETWEEN 0 AND 10000),
  ADD COLUMN unattributed_ms integer CHECK (unattributed_ms BETWEEN -1000000000 AND 86400000),
  ADD CONSTRAINT usage_events_diagnosis_legacy CHECK (send_attempts IS NOT NULL OR (whatsapp_sent_at IS NULL
    AND conversation_idle_ms IS NULL AND gateway_idle_ms IS NULL AND gateway_uptime_ms IS NULL AND agent_reused IS NULL
    AND history_messages IS NULL AND admission_ms IS NULL AND queue_ms IS NULL AND preparation_ms IS NULL
    AND compaction_ms IS NULL AND request_ms IS NULL AND tool_ms IS NULL AND send_ms IS NULL AND unattributed_ms IS NULL)),
  ADD CONSTRAINT usage_events_delivery CHECK ((whatsapp_sent_at IS NULL) = (delivery_ms IS NULL)
    AND (whatsapp_sent_at IS NULL OR received_at = whatsapp_sent_at + delivery_ms * interval '1 millisecond')),
  ADD CONSTRAINT usage_events_send_phase CHECK (send_attempts IS NULL OR (send_ms IS NULL) = (send_attempts = 0)),
  ADD CONSTRAINT usage_events_remainder CHECK (send_attempts IS NULL OR (unattributed_ms IS NULL) = (total_ms IS NULL)),
  ADD CONSTRAINT usage_events_agent_diagnosis CHECK (turn_kind = 'agent' OR (conversation_idle_ms IS NULL
    AND gateway_idle_ms IS NULL AND gateway_uptime_ms IS NULL AND agent_reused IS NULL AND history_messages IS NULL
    AND preparation_ms IS NULL AND compaction_ms IS NULL AND request_ms IS NULL AND tool_ms IS NULL));

-- One row per compaction attempt of the message's turn.
CREATE TABLE studio_private.usage_compactions (
  event_id bigint NOT NULL REFERENCES studio_private.usage_events(id),
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 10000),
  reason text NOT NULL CHECK (reason IN ('resume', 'threshold', 'other')),
  -- Offset from the reception of the message.
  start_ms integer CHECK (start_ms BETWEEN 0 AND 86400000),
  duration_ms integer NOT NULL CHECK (duration_ms BETWEEN 0 AND 86400000),
  -- Hermes' rough estimates, before and after.
  tokens_before bigint CHECK (tokens_before >= 0),
  tokens_after bigint CHECK (tokens_after >= 0),
  outcome text NOT NULL CHECK (outcome IN ('committed', 'nothing', 'failed', 'blocked')),
  PRIMARY KEY (event_id, ordinal)
);

-- One row per model request of the message, main or auxiliary.
CREATE TABLE studio_private.usage_model_requests (
  event_id bigint NOT NULL REFERENCES studio_private.usage_events(id),
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 10000),
  purpose text NOT NULL CHECK (purpose IN ('main', 'compression', 'title', 'other')),
  start_ms integer CHECK (start_ms BETWEEN 0 AND 86400000),
  duration_ms integer NOT NULL CHECK (duration_ms BETWEEN 0 AND 86400000),
  ttft_ms integer CHECK (ttft_ms BETWEEN 0 AND 86400000),
  input_tokens bigint CHECK (input_tokens >= 0),
  output_tokens bigint CHECK (output_tokens >= 0),
  cached_tokens bigint CHECK (cached_tokens >= 0),
  -- Upstream provider name as returned by OpenRouter: short, never a phone number.
  provider text CHECK (provider ~ '^[A-Za-z0-9][A-Za-z0-9 ._()/+-]{0,63}$' AND provider !~ '[0-9]{6}'),
  retries integer CHECK (retries BETWEEN 0 AND 10000),
  -- HTTP status of the provider's last error: never its message.
  error_status integer CHECK (error_status BETWEEN 100 AND 599),
  PRIMARY KEY (event_id, ordinal)
);

CREATE TRIGGER usage_compactions_no_update BEFORE UPDATE ON studio_private.usage_compactions
FOR EACH ROW EXECUTE FUNCTION studio_private.prevent_usage_event_change();
CREATE TRIGGER usage_compactions_no_delete BEFORE DELETE ON studio_private.usage_compactions
FOR EACH STATEMENT EXECUTE FUNCTION studio_private.prevent_usage_event_change();
CREATE TRIGGER usage_compactions_no_truncate BEFORE TRUNCATE ON studio_private.usage_compactions
FOR EACH STATEMENT EXECUTE FUNCTION studio_private.prevent_usage_event_change();
CREATE TRIGGER usage_model_requests_no_update BEFORE UPDATE ON studio_private.usage_model_requests
FOR EACH ROW EXECUTE FUNCTION studio_private.prevent_usage_event_change();
CREATE TRIGGER usage_model_requests_no_delete BEFORE DELETE ON studio_private.usage_model_requests
FOR EACH STATEMENT EXECUTE FUNCTION studio_private.prevent_usage_event_change();
CREATE TRIGGER usage_model_requests_no_truncate BEFORE TRUNCATE ON studio_private.usage_model_requests
FOR EACH STATEMENT EXECUTE FUNCTION studio_private.prevent_usage_event_change();

-- Same signature, owner and privileges: the broker's only write path, now
-- with the diagnosis and the per-compaction and per-request rows.
CREATE OR REPLACE FUNCTION studio_private.record_usage_event(p_teacher_id bigint, p_event jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  inserted bigint;
BEGIN
  IF p_event IS NULL OR jsonb_typeof(p_event) <> 'object' OR NOT (p_event ?& ARRAY[
      'turn_kind', 'received_at', 'replied_at', 'total_ms', 'model_ms', 'model', 'reasoning_effort',
      'input_tokens', 'output_tokens', 'context_tokens', 'context_window', 'context_percent',
      'compaction_threshold_tokens', 'compactions', 'tool_calls', 'model_requests', 'cost_usd',
      'send_outcome', 'send_http_status', 'send_error_code', 'whatsapp_sent_at', 'delivery_ms',
      'conversation_idle_ms', 'gateway_idle_ms', 'gateway_uptime_ms', 'agent_reused', 'history_messages',
      'admission_ms', 'queue_ms', 'preparation_ms', 'compaction_ms', 'request_ms', 'tool_ms', 'send_ms',
      'send_attempts', 'unattributed_ms', 'compaction_runs', 'model_request_runs'])
      OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(p_event)) <> 38
      -- A new event always carries its diagnosis: only old rows lack it.
      OR jsonb_typeof(p_event->'send_attempts') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_event->'compaction_runs') <> 'array' OR jsonb_typeof(p_event->'model_request_runs') <> 'array'
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_event->'compaction_runs') item
        WHERE CASE WHEN jsonb_typeof(item) = 'object' THEN (SELECT array_agg(key COLLATE "C" ORDER BY key COLLATE "C")
          FROM pg_catalog.jsonb_object_keys(item) key) IS DISTINCT FROM ARRAY['duration_ms', 'ordinal', 'outcome', 'reason', 'start_ms', 'tokens_after', 'tokens_before']::text[] ELSE true END)
      OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_event->'model_request_runs') item
        WHERE CASE WHEN jsonb_typeof(item) = 'object' THEN (SELECT array_agg(key COLLATE "C" ORDER BY key COLLATE "C")
          FROM pg_catalog.jsonb_object_keys(item) key) IS DISTINCT FROM ARRAY['cached_tokens', 'duration_ms', 'error_status', 'input_tokens', 'ordinal', 'output_tokens', 'provider', 'purpose', 'retries', 'start_ms', 'ttft_ms']::text[] ELSE true END) THEN
    RAISE EXCEPTION 'Invalid usage event' USING ERRCODE = '22023';
  END IF;
  INSERT INTO studio_private.usage_events (teacher_id, turn_kind, received_at, replied_at, total_ms, model_ms, model, reasoning_effort, input_tokens,
    output_tokens, context_tokens, context_window, context_percent, compaction_threshold_tokens, compactions,
    tool_calls, model_requests, cost_usd, send_outcome, send_http_status, send_error_code, whatsapp_sent_at,
    delivery_ms, conversation_idle_ms, gateway_idle_ms, gateway_uptime_ms, agent_reused, history_messages,
    admission_ms, queue_ms, preparation_ms, compaction_ms, request_ms, tool_ms, send_ms, send_attempts,
    unattributed_ms)
  VALUES (p_teacher_id, p_event->>'turn_kind', (p_event->>'received_at')::timestamptz, (p_event->>'replied_at')::timestamptz,
    (p_event->>'total_ms')::integer, (p_event->>'model_ms')::integer, p_event->>'model',
    p_event->>'reasoning_effort', (p_event->>'input_tokens')::bigint, (p_event->>'output_tokens')::bigint,
    (p_event->>'context_tokens')::bigint, (p_event->>'context_window')::bigint,
    (p_event->>'context_percent')::numeric, (p_event->>'compaction_threshold_tokens')::bigint,
    (p_event->>'compactions')::integer, (p_event->>'tool_calls')::integer,
    (p_event->>'model_requests')::integer, (p_event->>'cost_usd')::numeric, p_event->>'send_outcome',
    (p_event->>'send_http_status')::integer, (p_event->>'send_error_code')::integer,
    (p_event->>'whatsapp_sent_at')::timestamptz, (p_event->>'delivery_ms')::bigint,
    (p_event->>'conversation_idle_ms')::bigint, (p_event->>'gateway_idle_ms')::bigint,
    (p_event->>'gateway_uptime_ms')::bigint, (p_event->>'agent_reused')::boolean,
    (p_event->>'history_messages')::integer, (p_event->>'admission_ms')::integer,
    (p_event->>'queue_ms')::integer, (p_event->>'preparation_ms')::integer,
    (p_event->>'compaction_ms')::integer, (p_event->>'request_ms')::integer, (p_event->>'tool_ms')::integer,
    (p_event->>'send_ms')::integer, (p_event->>'send_attempts')::integer,
    (p_event->>'unattributed_ms')::integer)
  RETURNING id INTO inserted;
  INSERT INTO studio_private.usage_compactions (event_id, ordinal, reason, start_ms, duration_ms, tokens_before, tokens_after, outcome)
  SELECT inserted, (item->>'ordinal')::integer, item->>'reason', (item->>'start_ms')::integer, (item->>'duration_ms')::integer,
    (item->>'tokens_before')::bigint, (item->>'tokens_after')::bigint, item->>'outcome'
  FROM pg_catalog.jsonb_array_elements(p_event->'compaction_runs') item;
  INSERT INTO studio_private.usage_model_requests (event_id, ordinal, purpose, start_ms, duration_ms, ttft_ms, input_tokens,
    output_tokens, cached_tokens, provider, retries, error_status)
  SELECT inserted, (item->>'ordinal')::integer, item->>'purpose', (item->>'start_ms')::integer, (item->>'duration_ms')::integer,
    (item->>'ttft_ms')::integer, (item->>'input_tokens')::bigint, (item->>'output_tokens')::bigint, (item->>'cached_tokens')::bigint,
    item->>'provider', (item->>'retries')::integer, (item->>'error_status')::integer
  FROM pg_catalog.jsonb_array_elements(p_event->'model_request_runs') item;
  RETURN inserted;
END;
$$;

REVOKE ALL ON studio_private.usage_compactions, studio_private.usage_model_requests FROM PUBLIC, studio_agent, studio_broker, studio_grafana;
REVOKE ALL ON FUNCTION studio_private.record_usage_event(bigint, jsonb) FROM PUBLIC, studio_agent;
GRANT EXECUTE ON FUNCTION studio_private.record_usage_event(bigint, jsonb) TO studio_broker;

-- Grafana (REQ-OPS-012): the diagnosis columns appended to the events view and
-- two views of the per-compaction and per-request rows, with the reception
-- instant and the teacher of their event for the dashboard filters.
CREATE OR REPLACE VIEW studio_metrics.usage_events WITH (security_barrier) AS
  SELECT e.id, e.recorded_at, e.teacher_id, t.first_name AS teacher_first_name, t.last_name AS teacher_last_name,
    e.turn_kind, e.received_at, e.replied_at, e.total_ms, e.model_ms, e.model, e.reasoning_effort,
    e.input_tokens, e.output_tokens, e.context_tokens, e.context_window, e.context_percent,
    e.compaction_threshold_tokens, e.compactions, e.tool_calls, e.model_requests, e.cost_usd,
    e.send_outcome, e.send_http_status, e.send_error_code,
    e.whatsapp_sent_at, e.delivery_ms, e.conversation_idle_ms, e.gateway_idle_ms, e.gateway_uptime_ms, e.agent_reused,
    e.history_messages, e.admission_ms, e.queue_ms, e.preparation_ms, e.compaction_ms, e.request_ms, e.tool_ms, e.send_ms,
    e.send_attempts, e.unattributed_ms
  FROM studio_private.usage_events e
  LEFT JOIN studio_private.teachers t ON t.id = e.teacher_id;

CREATE VIEW studio_metrics.usage_compactions WITH (security_barrier) AS
  SELECT c.event_id, c.ordinal, e.received_at, e.teacher_id, c.reason, c.start_ms, c.duration_ms, c.tokens_before,
    c.tokens_after, c.outcome
  FROM studio_private.usage_compactions c
  JOIN studio_private.usage_events e ON e.id = c.event_id;

CREATE VIEW studio_metrics.usage_model_requests WITH (security_barrier) AS
  SELECT r.event_id, r.ordinal, e.received_at, e.teacher_id, r.purpose, r.start_ms, r.duration_ms, r.ttft_ms,
    r.input_tokens, r.output_tokens, r.cached_tokens, r.provider, r.retries, r.error_status
  FROM studio_private.usage_model_requests r
  JOIN studio_private.usage_events e ON e.id = r.event_id;

REVOKE ALL ON studio_metrics.usage_compactions, studio_metrics.usage_model_requests FROM PUBLIC, studio_agent, studio_broker, studio_grafana;
GRANT SELECT ON studio_metrics.usage_compactions, studio_metrics.usage_model_requests TO studio_grafana;

COMMIT;
