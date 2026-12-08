import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from 'pg';
import { proxyHeaders } from '../dist/src/conversation-proxy.js';
import { runProcess } from '../dist/src/conversation-process.js';
import { assignmentScenarioMatches, attendanceScenarioMatches, fixtureCancellationReason, fixtureRuleDeactivationReason, hasHomeChannelNotice, historyPreserved, responseMatches, scenarioLaterTime, scenarioRelativeDate, scenarioRelativeTimestamp, seededTeacherFixturesMatch, snapshotsMatch, stateMatches, teacherScenarioMatches } from '../dist/src/conversation.js';
import { addCompletion, budgetReached, completeCost, CompletionUsageReader, emptyTotals, parseBudget, recordedSpending, sentReasoning } from '../dist/src/conversation-usage.js';
import { continueAfterText, firstTextError, scenarioContinues, turnOutcome } from '../dist/src/conversation-turns.js';
import { reasoningEffort } from './compaction-policy.mjs';
import { diagnoseModelRequest, diagnoseResponse } from '../dist/src/conversation-diagnostics.js';

const apiKey = process.env.OPENROUTER_API_KEY?.trim();
if (!apiKey) {
  console.error('OPENROUTER_API_KEY mancante: configurare la credenziale esterna prima della prova.');
  process.exit(1);
}
let catalog;
try {
  catalog = JSON.parse(await readFile('scenarios/basic.json', 'utf8'));
} catch {
  console.error('Catalogo scenari non leggibile.');
  process.exit(1);
}
if (catalog?.version !== 1 || !Array.isArray(catalog.scenarios) || !catalog.scenarios.length) {
  console.error('Catalogo scenari non valido.');
  process.exit(1);
}
const model = process.env.CONVERSATION_MODEL || 'openai/gpt-6.1-terra';
if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(model)) {
  console.error('Identificativo del modello non valido.');
  process.exit(1);
}
let effort;
try {
  effort = reasoningEffort(process.env.CONVERSATION_REASONING_EFFORT);
} catch {
  console.error('Livello di thinking non valido.');
  process.exit(1);
}
// Optional results file (one JSON line per scenario, no texts) and spending cap
// over the costs recorded there plus this run.
const resultsFile = process.env.CONVERSATION_RESULTS || null;
let budget;
const recordedCost = async () => resultsFile ? recordedSpending(await readFile(resultsFile, 'utf8').catch((error) => { if (error.code === 'ENOENT') return ''; throw error; })) : 0;
let recorded;
try {
  budget = parseBudget(process.env.CONVERSATION_BUDGET_USD);
  recorded = await recordedCost();
} catch {
  console.error('Budget o file dei risultati non valido.');
  process.exit(1);
}
const runId = randomBytes(4).toString('hex');
const runTotals = { scenarios: 0, ok: 0, turns: 0, cost: 0, requests: 0, unreported: 0 };
let budgetStopped = false;
let creditStopped = false;
let interrupted = false;
process.on('SIGINT', () => { interrupted = true; });
process.on('SIGTERM', () => { interrupted = true; });
const safeEnv = Object.fromEntries(['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'XDG_RUNTIME_DIR', 'TMPDIR', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NO_PROXY', 'HTTPS_PROXY', 'HTTP_PROXY'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
let failed = false;
const selectedId = process.env.CONVERSATION_SCENARIO;
const continueText = continueAfterText(process.env.CONVERSATION_CONTINUE);
const diagnostics = process.env.CONVERSATION_DIAGNOSTICS === '1';
if (diagnostics && !['consultazione-presenze-statistiche',
  'assenza-anticipata-singola-annullamento', 'consultazione-pianificazione'].includes(selectedId)) {
  console.error('Diagnostica mirata ammessa solo per uno dei tre scenari autorizzati.');
  process.exit(1);
}
if (selectedId && !catalog.scenarios.some((scenario) => scenario.id === selectedId)) {
  console.error('Scenario richiesto non presente nel catalogo.');
  process.exit(1);
}
for (const scenario of catalog.scenarios.filter((entry) => !selectedId || entry.id === selectedId)) {
  if (interrupted) { failed = true; break; }
  // Without a results file the spending of this run is kept in memory only.
  try { recorded = resultsFile ? await recordedCost() : runTotals.cost; } catch {
    console.error('File dei risultati non valido.');
    failed = true;
    break;
  }
  if (budgetReached(budget, recorded, 0)) { budgetStopped = true; failed = true; break; }
  if (!/^[a-z0-9-]{1,80}$/.test(scenario.id) || !/^1555555\d{4}$/.test(scenario.sender)
      || !Array.isArray(scenario.turns) || !scenario.turns.length
      || scenario.initial?.clients?.length !== 0 || scenario.initial?.rules?.length !== 0) {
    console.error('Catalogo non valido o stato iniziale non supportato.');
    failed = true;
    break;
  }
  // The sender is always a registered identity, with a name different from the
  // optional WhatsApp profile; it is also the single configured manager.
  const identity = scenario.identity;
  const validName = (value) => typeof value === 'string' && /^[\p{L}' ]{1,60}$/u.test(value) && value === value.trim();
  if (!identity || !validName(identity.firstName) || !validName(identity.lastName)
      || (identity.teacher !== undefined && typeof identity.teacher !== 'boolean') || 'teacherLinks' in scenario
      || (scenario.profile !== undefined && scenario.profile === `${identity.firstName} ${identity.lastName}`)) {
    console.error('Identità sintetica del catalogo non valida.');
    failed = true;
    break;
  }
  const registeredName = `${identity.firstName} ${identity.lastName}`;
  const directory = await mkdtemp(join(tmpdir(), 'pilates-conversation-'));
  const project = `pilates-conv-${randomBytes(8).toString('hex')}`;
  const secrets = {
    'db-admin': randomBytes(32).toString('hex'),
    'db-migrator': randomBytes(32).toString('hex'),
    'db-agent': randomBytes(32).toString('hex'),
    'db-broker': randomBytes(32).toString('hex'), 'db-grafana': randomBytes(32).toString('hex'),
    'bridge-token': randomBytes(32).toString('hex'),
    'openrouter-key': randomBytes(32).toString('hex'),
    'whatsapp-access-token': randomBytes(32).toString('hex'),
    'whatsapp-app-secret': randomBytes(32).toString('hex'),
    'whatsapp-verify-token': randomBytes(32).toString('hex'),
    'whatsapp-manager-phone': `+${scenario.sender}`,
    'whatsapp-phone-number-id': '123456789012345',
  };
  const override = join(directory, 'override.yaml');
  const env = { ...safeEnv, COMPOSE_ENV_FILES: '/dev/null', SECRETS_DIR: directory, POSTGRES_PORT: '0', WHATSAPP_WEBHOOK_PORT: '0', WHATSAPP_WEBHOOK_PATH: '/whatsapp/webhook', PILATES_MODEL: model, PILATES_REASONING_EFFORT: effort };
  const compose = (...args) => execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', '-f', override, ...args], { env, encoding: 'utf8', stdio: 'pipe', timeout: 240_000 });
  let client;
  let broker;
  let proxy;
  const proxyStats = { requests: 0, denied: 0, completed: 0, failures: 0, status: 0 };
  let diagnosticModelEvents = [];
  const totals = emptyTotals();
  let inFlight = 0;
  let turnsRun = 0;
  const turnOutcomes = [];
  const httpErrors = [];
  let outcome = 'infrastructure';
  let databaseOk = null;
  const startedAt = Date.now();
  let stage = 'preparazione';
  let cleanupFailed = false;
  let composeReady = false;
  try {
    await Promise.all(Object.entries(secrets).map(([name, value]) => writeFile(join(directory, name), value, { mode: 0o600 })));
    await writeFile(join(directory, 'config.yaml'), (await readFile('hermes/config.yaml', 'utf8')).replace('\ndisplay:\n', '\ndisplay:\n  tool_progress: off\n'));
    const socketDirectory = join(directory, 'socket');
    await mkdir(socketDirectory, { mode: 0o700 });
    // Hermes sends the reasoning level only to openrouter.ai hosts: inside the
    // project network the relay answers to a subdomain of it.
    await writeFile(override, `services:\n  model-proxy:\n    image: ${project}-hermes\n    entrypoint: ["/opt/hermes/.venv/bin/python", "/model_proxy.py"]\n    volumes:\n      - ${JSON.stringify(`${resolve('scenarios/model_proxy.py')}:/model_proxy.py:ro`)}\n      - ${JSON.stringify(`${socketDirectory}:/run/host-proxy:ro`)}\n    logging:\n      driver: none\n    networks:\n      default:\n        aliases: [relay.openrouter.ai]\n  meta-stub:\n    image: ${project}-hermes\n    entrypoint: ["/opt/hermes/.venv/bin/python", "/meta_stub.py"]\n    volumes:\n      - ${JSON.stringify(`${resolve('scenarios/meta_stub.py')}:/meta_stub.py:ro`)}\n    logging:\n      driver: none\n  hermes:\n    environment:\n      OPENROUTER_BASE_URL: http://relay.openrouter.ai:8089/api/v1\n      NO_PROXY: relay.openrouter.ai,model-proxy,meta-stub,localhost,127.0.0.1\n    volumes:\n      - ${JSON.stringify(`${resolve('scenarios/gateway-launcher.sh')}:/opt/hermes/libexec/hermes:ro`)}\n      - ${JSON.stringify(`${join(directory, 'config.yaml')}:/opt/data/config.yaml:ro`)}\n`);
    composeReady = true;
    stage = 'costruzione immagine';
    compose('build', 'hermes');
    if (interrupted) throw new Error('interrupted');
    stage = 'avvio PostgreSQL';
    compose('up', '-d', '--wait', 'postgres');
    stage = 'bootstrap database';
    compose('run', '--rm', 'db-bootstrap');
    const address = (service) => {
      const id = compose('ps', '-q', service).trim();
      const ip = execFileSync('docker', ['inspect', '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', id], { env, encoding: 'utf8', stdio: 'pipe' }).trim();
      if (!ip) throw new Error('address');
      return ip;
    };
    stage = 'indirizzo PostgreSQL';
    const host = address('postgres');
    // Keep the real key only in this process. A relay uses a private Unix
    // socket and a random synthetic token; only this proxy attaches the real
    // key to HTTPS requests. Neither Docker nor a secret file sees it.
    proxy = createServer((incoming, outgoing) => {
      proxyStats.requests++;
      const headers = proxyHeaders(incoming.method, incoming.url, incoming.headers, secrets['openrouter-key'], apiKey);
      if (!headers) {
        proxyStats.denied++;
        outgoing.writeHead(403).end();
        return;
      }
      const completion = incoming.method === 'POST';
      if (completion && (budgetStopped || budgetReached(budget, recorded, totals.reportedCost))) {
        budgetStopped = true;
        outgoing.writeHead(402).end();
        return;
      }
      // Each admitted completion is counted exactly once; an HTTP error is not a
      // generation, an interrupted response has no reported cost.
      let counted = !completion;
      if (completion) inFlight++;
      const account = (usage, generated = true) => {
        if (counted) return;
        counted = true;
        inFlight--;
        if (generated) addCompletion(totals, usage);
      };
      const upstream = httpsRequest({ hostname: 'openrouter.ai', port: 443, path: incoming.url, method: incoming.method, headers, timeout: 120_000 }, (response) => {
        proxyStats.completed++;
        proxyStats.status = response.statusCode || 0;
        const responseHeaders = { ...response.headers };
        delete responseHeaders.connection;
        delete responseHeaders['transfer-encoding'];
        outgoing.writeHead(response.statusCode || 502, responseHeaders);
        if (completion && (response.statusCode || 502) >= 400) httpErrors.push(response.statusCode || 502);
        // The account has no credit left: stop instead of recording false failures.
        if (completion && response.statusCode === 402) { creditStopped = true; interrupted = true; }
        if ((response.statusCode || 502) >= 400) account(null, false);
        else if (completion) {
          const reader = new CompletionUsageReader(/event-stream/.test(response.headers['content-type'] ?? ''));
          response.on('data', (chunk) => reader.push(chunk));
          response.on('close', () => account(reader.end()));
        }
        response.pipe(outgoing);
      });
      upstream.on('timeout', () => upstream.destroy());
      upstream.on('error', () => { account(null); proxyStats.failures++; if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); });
      incoming.on('error', () => upstream.destroy());
      upstream.on('close', () => { if (!upstream.res) account(null); });
      if (completion) {
        let chunks = []; let size = 0;
        incoming.on('data', (chunk) => { size += chunk.length; if (size <= 4_000_000) chunks.push(chunk); else chunks = []; });
        incoming.on('end', () => {
          try {
            const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const sent = sentReasoning(request);
            if (sent && !totals.efforts.includes(sent)) totals.efforts.push(sent);
            if (diagnostics && Array.isArray(request.tools) && request.tools.length) diagnosticModelEvents = diagnoseModelRequest(request);
          } catch { /* diagnostics never affect relay delivery or echo a payload */ }
          chunks = [];
        });
      }
      incoming.pipe(upstream);
    });
    await new Promise((resolveListen, reject) => {
      proxy.once('error', reject);
      proxy.listen(join(socketDirectory, 'socket'), resolveListen);
    });
    await chmod(join(socketDirectory, 'socket'), 0o600);
    stage = 'migrazioni';
    const url = new URL(`postgresql://${host}:5432/studio?schema=public`);
    url.username = 'studio_migrator';
    url.password = secrets['db-migrator'];
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: { ...env, DATABASE_URL: url.toString() }, stdio: 'pipe', timeout: 120_000 });
    client = new Client({ host, port: 5432, database: 'studio', user: 'studio_migrator', password: secrets['db-migrator'], connectionTimeoutMillis: 15_000, query_timeout: 30_000 });
    stage = 'connessione database';
    await client.connect();
    // Identities exist only through the guided management functions, called by
    // the trusted broker login exactly as /anagrafica does; no row is written
    // directly. Synthetic phones of the other teachers are never sent anywhere.
    stage = 'censimento sintetico';
    broker = new Client({ host, port: 5432, database: 'studio', user: 'studio_broker', password: secrets['db-broker'], connectionTimeoutMillis: 15_000, query_timeout: 30_000 });
    await broker.connect();
    const emptyBefore = Number((await client.query('SELECT (SELECT count(*) FROM studio_private.teachers) + (SELECT count(*) FROM studio_private.clients) AS n')).rows[0].n);
    if (emptyBefore !== 0) throw new Error('initial state');
    const manage = (operation, firstName, lastName, phone) => broker.query('SELECT * FROM studio_private.manage_teacher_identity($1, $2, $3, NULL, $4, $5, $6)',
      [scenario.sender, `+${scenario.sender}`, operation, firstName, lastName, phone]);
    const operatorId = String((await manage('bootstrap', identity.firstName, identity.lastName, `+${scenario.sender}`)).rows[0].id);
    for (const [position, person] of (scenario.setup?.teachers ?? []).entries()) {
      if (`${person.firstName} ${person.lastName}` === registeredName) continue;
      await manage('enroll', person.firstName, person.lastName, `+1555556${String(position).padStart(4, '0')}`);
    }
    // The operator's own registry row is part of the scenario only when the
    // scenario treats the sender as one of its teachers.
    const hiddenTeacher = identity.teacher ? null : operatorId;
    stage = 'avvio gateway e sostituti';
    await runProcess('docker', ['compose', '-p', project, '-f', 'compose.yaml', '-f', override, 'up', '-d', '--wait', '--wait-timeout', '150', 'model-proxy', 'meta-stub', 'hermes'], env, 240_000);
    stage = 'indirizzi gateway e sostituto Meta';
    const gateway = `http://${address('hermes')}:8090/whatsapp/webhook`;
    const observations = `http://${address('meta-stub')}:8088/observations`;
    const queryObservations = `http://${address('meta-stub')}:8088/synthetic-query-observations`;
    const aggregateCount = async () => {
      const data = await (await fetch(queryObservations, { signal: AbortSignal.timeout(15_000) })).json();
      if (!Number.isSafeInteger(data.aggregates) || data.aggregates < 0) throw new Error('invalid audit');
      return data.aggregates;
    };
    let count = 0;
    stage = 'stato iniziale';
    const snapshot = async () => {
      const clients = (await client.query('SELECT id::text AS id, first_name AS "firstName", last_name AS "lastName", created_by_phone AS "authorPhone", created_by_name AS "authorName", created_at::text AS "createdAt" FROM studio_private.clients ORDER BY id')).rows;
      const rules = (await client.query(`SELECT r.id::text AS id, r.created_at::text AS "createdAt", r.rule_text AS text, r.created_by_phone AS "authorPhone", r.created_by_name AS "authorName", (r.deactivated_at IS NULL) AS active, (r.created_at IS NOT NULL) AS "hasCreatedAt",
        r.deactivated_at::text AS "deactivatedAt", r.deactivated_by_phone AS "deactivatedByPhone", r.deactivated_by_name AS "deactivatedByName", r.deactivation_reason AS "deactivationReason",
        COALESCE((SELECT json_agg(c.first_name || ' ' || c.last_name ORDER BY c.id) FROM app.rule_clients rc JOIN app.clients c ON c.id = rc.client_id WHERE rc.rule_id = r.id), '[]'::json) AS clients,
        COALESCE((SELECT json_agg(json_build_object('weekday', s.weekday, 'time', to_char(s.start_time, 'HH24:MI')) ORDER BY s.weekday, s.start_time) FROM app.rule_slots s WHERE s.rule_id = r.id), '[]'::json) AS slots
        FROM studio_private.training_rules r ORDER BY r.id`)).rows;
      const attendance = (await client.query(`SELECT a.id::text AS id, c.first_name || ' ' || c.last_name AS client,
        to_char(a.lesson_date, 'YYYY-MM-DD') AS "lessonDate", to_char(a.start_time, 'HH24:MI') AS time,
        a.outcome, a.created_at::text AS "createdAt", a.created_by_phone AS "authorPhone", a.created_by_name AS "authorName",
        a.cancelled_at::text AS "cancelledAt", a.cancelled_by_phone AS "cancelledByPhone", a.cancelled_by_name AS "cancelledByName", a.cancellation_reason AS "cancellationReason"
        FROM studio_private.attendance a JOIN app.clients c ON c.id = a.client_id ORDER BY a.id`)).rows;
      const planned = (await client.query(`SELECT p.id::text AS id, c.first_name || ' ' || c.last_name AS client,
        to_char(p.lesson_date, 'YYYY-MM-DD') AS "lessonDate", to_char(p.start_time, 'HH24:MI') AS time,
        p.created_at::text AS "createdAt", p.created_by_phone AS "authorPhone", p.created_by_name AS "authorName",
        p.cancelled_at::text AS "cancelledAt", p.cancelled_by_phone AS "cancelledByPhone", p.cancelled_by_name AS "cancelledByName", p.cancellation_reason AS "cancellationReason"
        FROM studio_private.planned_participations p JOIN app.clients c ON c.id = p.client_id ORDER BY p.id`)).rows;
      const teachers = (await client.query('SELECT id::text AS id, first_name AS "firstName", last_name AS "lastName", created_by_phone AS "authorPhone", created_by_name AS "authorName", created_at::text AS "createdAt" FROM studio_private.teachers WHERE $1::bigint IS NULL OR id <> $1::bigint ORDER BY id', [hiddenTeacher])).rows;
      const teacherRules = (await client.query(`SELECT r.id::text AS id, t.first_name || ' ' || t.last_name AS teacher, r.rule_text AS text,
        r.created_at::text AS "createdAt", r.created_by_phone AS "authorPhone", r.created_by_name AS "authorName",
        r.deactivated_at::text AS "deactivatedAt", r.deactivated_by_phone AS "deactivatedByPhone", r.deactivated_by_name AS "deactivatedByName", r.deactivation_reason AS "deactivationReason",
        COALESCE((SELECT json_agg(json_build_object('weekday', i.weekday, 'min', to_char(i.start_time_min, 'HH24:MI'), 'max', to_char(i.start_time_max, 'HH24:MI'), 'isActive', i.is_active) ORDER BY i.weekday, i.start_time_min, i.start_time_max)
          FROM app.teacher_rule_intervals i WHERE i.rule_id = r.id), '[]'::json) AS intervals
        FROM studio_private.teacher_rules r JOIN app.teachers t ON t.id = r.teacher_id ORDER BY r.id`)).rows;
      const teacherAssignments = (await client.query(`SELECT a.id::text AS id, a.teacher_id::text AS "teacherId", t.first_name || ' ' || t.last_name AS teacher,
        to_char(a.lesson_date, 'YYYY-MM-DD') AS "lessonDate", to_char(a.start_time, 'HH24:MI') AS time,
        a.created_at::text AS "createdAt", a.created_by_phone AS "authorPhone", a.created_by_name AS "authorName", a.cancelled_at::text AS "cancelledAt",
        a.cancelled_by_phone AS "cancelledByPhone", a.cancelled_by_name AS "cancelledByName", a.cancellation_reason AS "cancellationReason"
        FROM studio_private.teacher_assignments a JOIN app.teachers t ON t.id = a.teacher_id ORDER BY a.id`)).rows;
      return { clients, rules, attendance, planned, teachers, teacherRules, teacherAssignments };
    };
    let previous = await snapshot();
    const registeredTeachers = new Set((scenario.setup?.teachers ?? []).map((person) => `${person.firstName} ${person.lastName}`));
    if (identity.teacher) registeredTeachers.add(registeredName);
    if (!stateMatches({ ...previous, teachers: [] }, scenario.initial)
      || previous.teachers.length !== registeredTeachers.size) throw new Error('initial state');
    const reference = new Date();
    // $LATER_TIME is a start time later today, for lessons not yet started.
    const laterTime = scenarioLaterTime(reference);
    const usesLaterTime = JSON.stringify(scenario).includes('$LATER_TIME');
    if (usesLaterTime && !laterTime) {
      stage = 'orario odierno successivo non disponibile vicino alla mezzanotte';
      throw new Error('later time');
    }
    const laterValue = (value) => (typeof value === 'string' ? value.replaceAll('$LATER_TIME', laterTime ?? '') : value);
    const relativeDate = (value) => scenarioRelativeDate(reference, value);
    const relativeTimestamp = (value) => scenarioRelativeTimestamp(reference, value);
    let seededSnapshot;
    if (scenario.setup) {
      stage = 'preparazione dati sintetici';
      const setup = { ...scenario.setup,
        attendance: scenario.setup.attendance?.map((row) => ({ ...row,
          lessonDate: relativeDate(row.lessonDate), createdAt: relativeTimestamp(row.createdAt), cancelledAt: relativeTimestamp(row.cancelledAt) })),
        teacherRules: scenario.setup.teacherRules?.map((rule) => ({ ...rule,
          createdAt: relativeTimestamp(rule.createdAt), deactivatedAt: relativeTimestamp(rule.deactivatedAt) })),
        assignments: scenario.setup.assignments?.map((row) => ({ ...row,
          lessonDate: relativeDate(row.lessonDate), createdAt: relativeTimestamp(row.createdAt), cancelledAt: relativeTimestamp(row.cancelledAt) })),
        planned: scenario.setup.planned?.map((row) => ({ ...row, lessonDate: relativeDate(row.lessonDate), time: laterValue(row.time) })) };
      if (!Array.isArray(setup.clients) || !Array.isArray(setup.rules) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(setup.createdAt)) throw new Error('setup');
      await client.query('BEGIN');
      // The isolated migration owner installs the same identity-bound context
      // the broker would bind: author and name come from the registry row.
      await client.query(`INSERT INTO studio_private.author_context (backend_pid, transaction_id, sender, profile_name, expires_at, sender_teacher_id, identity_revision)
        SELECT pg_backend_pid(), txid_current(), $1, first_name || ' ' || last_name, clock_timestamp() + interval '10 minutes', id, identity_revision
          FROM studio_private.teachers WHERE id = $2`, [scenario.sender, operatorId]);
      const ids = new Map();
      for (const person of setup.clients) {
        const result = await client.query('INSERT INTO app.clients (first_name, last_name, created_at) VALUES ($1, $2, $3) RETURNING id', [person.firstName, person.lastName, setup.createdAt]);
        ids.set(`${person.firstName} ${person.lastName}`, result.rows[0].id);
      }
      for (const rule of setup.rules) {
        const createdAt = rule.createdAt ?? setup.createdAt;
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(createdAt)
          || (rule.deactivatedAt && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(rule.deactivatedAt))) throw new Error('setup dates');
        const result = await client.query('INSERT INTO app.training_rules (rule_text, created_at) VALUES ($1, $2) RETURNING id', [rule.text, createdAt]);
        const id = result.rows[0].id;
        for (const name of rule.clients) {
          if (!ids.has(name)) throw new Error('unknown client');
          await client.query('INSERT INTO app.rule_clients (rule_id, client_id) VALUES ($1, $2)', [id, ids.get(name)]);
        }
        for (const slot of rule.slots) await client.query('INSERT INTO app.rule_slots (rule_id, weekday, start_time) VALUES ($1, $2, $3)', [id, slot.weekday, slot.time]);
        if (rule.active === false) await client.query("UPDATE app.training_rules SET deactivated_at = $2, deactivation_reason = 'Fine abitudine sintetica' WHERE id = $1", [id, rule.deactivatedAt ?? setup.createdAt]);
      }
      // Teachers were registered above; current teacher rules use the normal
      // authenticated triggers, start now and only apply to later lessons.
      const teacherIds = new Map();
      for (const person of setup.teachers ?? []) {
        const result = await client.query('SELECT id FROM app.teachers WHERE first_name = $1 AND last_name = $2', [person.firstName, person.lastName]);
        if (result.rows.length !== 1) throw new Error('teacher fixture');
        teacherIds.set(`${person.firstName} ${person.lastName}`, result.rows[0].id);
      }
      const pastInstant = (value) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value ?? '') && Date.parse(value) < Date.now();
      for (const rule of setup.teacherRules ?? []) {
        if (!teacherIds.has(rule.teacher) || !Array.isArray(rule.intervals) || !rule.intervals.length || rule.inactive
          || (rule.createdAt && !pastInstant(rule.createdAt))
          || (rule.deactivatedAt && (!rule.createdAt || !pastInstant(rule.deactivatedAt) || Date.parse(rule.deactivatedAt) <= Date.parse(rule.createdAt)))) throw new Error('teacher fixture');
      }
      for (const row of setup.assignments ?? []) {
        if (!teacherIds.has(row.teacher) || !/^\d{4}-\d\d-\d\d$/.test(row.lessonDate) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.time)
          || !pastInstant(row.createdAt) || (row.cancelledAt && (!pastInstant(row.cancelledAt) || Date.parse(row.cancelledAt) <= Date.parse(row.createdAt)))) throw new Error('assignment fixture');
      }
      const insertIntervals = async (ruleId, intervals) => {
        for (const interval of intervals) {
          await client.query('INSERT INTO app.teacher_rule_intervals (rule_id, weekday, start_time_min, start_time_max) VALUES ($1, $2, $3, $4)', [ruleId, interval.weekday, interval.min, interval.max]);
        }
      };
      const historicalRules = (setup.teacherRules ?? []).filter((rule) => rule.createdAt);
      if (historicalRules.length || setup.assignments?.length) {
        // Retrodated synthetic history: the isolated migrator bypasses only the
        // two author triggers, inside this transaction and before any turn.
        stage = 'preparazione fixture insegnanti: disabilitazione trigger';
        await client.query('ALTER TABLE studio_private.teacher_rules DISABLE TRIGGER teacher_rules_author');
        await client.query('ALTER TABLE studio_private.teacher_assignments DISABLE TRIGGER teacher_assignments_author');
        stage = 'preparazione fixture insegnanti: inserimento';
        for (const rule of historicalRules) {
          const result = await client.query('INSERT INTO studio_private.teacher_rules (teacher_id, rule_text, created_at, created_by_phone, created_by_name) VALUES ($1, $2, $3, $4, $5) RETURNING id',
            [teacherIds.get(rule.teacher), rule.text, rule.createdAt, scenario.sender, registeredName]);
          await insertIntervals(result.rows[0].id, rule.intervals);
          if (rule.deactivatedAt) {
            await client.query('UPDATE studio_private.teacher_rules SET deactivated_at = $2, deactivated_by_phone = $3, deactivated_by_name = $4, deactivation_reason = $5 WHERE id = $1',
              [result.rows[0].id, rule.deactivatedAt, scenario.sender, registeredName, fixtureRuleDeactivationReason]);
          }
        }
        for (const row of setup.assignments ?? []) {
          await client.query(`INSERT INTO studio_private.teacher_assignments (teacher_id, lesson_date, start_time, created_at, created_by_phone, created_by_name,
            cancelled_at, cancelled_by_phone, cancelled_by_name, cancellation_reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [teacherIds.get(row.teacher), row.lessonDate, row.time, row.createdAt, scenario.sender, registeredName,
            row.cancelledAt ?? null, row.cancelledAt ? scenario.sender : null, row.cancelledAt ? registeredName : null,
            row.cancelledAt ? fixtureCancellationReason : null]);
        }
        stage = 'preparazione fixture insegnanti: riabilitazione trigger';
        // ALTER TABLE refuses pending deferred events: run the completeness
        // checks of the seeded rules now, then restore the deferred mode.
        await client.query('SET CONSTRAINTS studio_private.teacher_rules_complete IMMEDIATE');
        await client.query('SET CONSTRAINTS studio_private.teacher_rules_complete DEFERRED');
        await client.query('ALTER TABLE studio_private.teacher_rules ENABLE TRIGGER teacher_rules_author');
        await client.query('ALTER TABLE studio_private.teacher_assignments ENABLE TRIGGER teacher_assignments_author');
      }
      for (const rule of (setup.teacherRules ?? []).filter((entry) => !entry.createdAt)) {
        const result = await client.query('INSERT INTO app.teacher_rules (teacher_id, rule_text) VALUES ($1, $2) RETURNING id', [teacherIds.get(rule.teacher), rule.text]);
        await insertIntervals(result.rows[0].id, rule.intervals);
      }
      // Seed synthetic historical rows with the migrator, restoring the author
      // trigger inside the same transaction before any conversational turn.
      if (setup.attendance?.length) {
        stage = 'preparazione fixture presenze: disabilitazione trigger';
        await client.query('ALTER TABLE studio_private.attendance DISABLE TRIGGER attendance_author');
        stage = 'preparazione fixture presenze: inserimento';
        for (const row of setup.attendance) {
          if (!ids.has(row.client) || !/^\d{4}-\d\d-\d\d$/.test(row.lessonDate)
            || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.time)
            || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(row.createdAt)
            || !['present', 'excused_absence', 'unexcused_absence'].includes(row.outcome)
            || (row.cancelledAt && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(row.cancelledAt)
              || Date.parse(row.cancelledAt) <= Date.parse(row.createdAt)))) throw new Error('attendance fixture');
          await client.query(`INSERT INTO studio_private.attendance (client_id, lesson_date, start_time, outcome, created_at, created_by_phone, created_by_name,
            cancelled_at, cancelled_by_phone, cancelled_by_name, cancellation_reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [ids.get(row.client), row.lessonDate, row.time, row.outcome, row.createdAt, scenario.sender, registeredName,
            row.cancelledAt ?? null, row.cancelledAt ? scenario.sender : null, row.cancelledAt ? registeredName : null,
            row.cancelledAt ? fixtureCancellationReason : null]);
        }
        stage = 'preparazione fixture presenze: riabilitazione trigger';
        await client.query('ALTER TABLE studio_private.attendance ENABLE TRIGGER attendance_author');
      }
      // Planned participations are created through the normal author trigger,
      // which accepts past and future lessons; a cancelled one is cancelled now.
      for (const row of setup.planned ?? []) {
        if (!ids.has(row.client) || !/^\d{4}-\d\d-\d\d$/.test(row.lessonDate) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.time)) throw new Error('planned fixture');
        const result = await client.query('INSERT INTO app.planned_participations (client_id, lesson_date, start_time) VALUES ($1, $2, $3) RETURNING id', [ids.get(row.client), row.lessonDate, row.time]);
        if (row.cancelled) await client.query('UPDATE app.planned_participations SET cancelled_at = clock_timestamp(), cancellation_reason = $2 WHERE id = $1', [result.rows[0].id, fixtureCancellationReason]);
      }
      stage = 'preparazione fixture: verifica';
      await client.query('DELETE FROM studio_private.author_context WHERE backend_pid = pg_backend_pid() AND transaction_id = txid_current()');
      await client.query('COMMIT');
      seededSnapshot = await snapshot();
      const author = { authorPhone: scenario.sender, authorName: registeredName };
      const expected = {
        clients: setup.clients.map((person) => ({ ...person, ...author })),
        rules: setup.rules.map((rule) => ({ textContains: [rule.text], clients: rule.clients, slots: rule.slots, ...author,
          deactivation: rule.active === false ? { ...author, reasonAnyOf: ['Fine abitudine sintetica'] } : undefined })),
      };
      const setupRows = (setup.attendance ?? []).map((row) => ({ ...row, ...author,
        cancellation: row.cancelledAt ? { ...author, reasonAnyOf: [fixtureCancellationReason] } : undefined }));
      const setupPlanned = (setup.planned ?? []).map((row) => ({ client: row.client, lessonDate: row.lessonDate, time: row.time, ...author,
        cancellation: row.cancelled ? { ...author, reasonAnyOf: [fixtureCancellationReason] } : undefined }));
      const fixtureTimes = (await client.query("SELECT created_at::text AS created, cancelled_at::text AS cancelled, created_at < ((lesson_date + start_time) AT TIME ZONE 'Europe/Rome') AS anticipated, ((lesson_date + start_time) AT TIME ZONE 'Europe/Rome') <= clock_timestamp() AS started FROM app.attendance ORDER BY id")).rows;
      const teacherRules = new Map();
      for (const rule of setup.teacherRules ?? []) {
        const key = JSON.stringify([rule.teacher, !!rule.deactivatedAt]);
        const group = teacherRules.get(key) ?? { teacher: rule.teacher, inactive: !!rule.deactivatedAt, intervals: [], ruleCount: 0 };
        group.intervals.push(...rule.intervals);
        group.ruleCount++;
        teacherRules.set(key, group);
      }
      // All author triggers must be enabled again before the first turn, and
      // seeded lessons must be valid local times, as the trigger would require.
      const triggers = (await client.query(`SELECT tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal AND tgname = ANY($1)
        AND tgrelid IN ('studio_private.teacher_rules'::regclass, 'studio_private.teacher_assignments'::regclass, 'studio_private.attendance'::regclass)`,
      [['teacher_rules_author', 'teacher_assignments_author', 'attendance_author']])).rows;
      const invalidLessons = Number((await client.query(`SELECT count(*) FROM app.teacher_assignments
        WHERE ((lesson_date + start_time) AT TIME ZONE 'Europe/Rome') AT TIME ZONE 'Europe/Rome' <> lesson_date + start_time`)).rows[0].count);
      if (triggers.length !== 3 || triggers.some((row) => row.tgenabled !== 'O') || invalidLessons) throw new Error('setup triggers');
      if (!teacherScenarioMatches({ ...seededSnapshot, clients: [], rules: [], attendance: [], planned: [], teacherAssignments: [] },
        { teachers: setup.teachers ?? [], rules: [...teacherRules.values()] }, scenario.sender, registeredName)
        || !seededTeacherFixturesMatch(seededSnapshot, setup.teacherRules ?? [], setup.assignments ?? [], scenario.sender, registeredName)
        || !stateMatches({ ...seededSnapshot, attendance: [], planned: [], teachers: [], teacherRules: [], teacherAssignments: [] }, expected)
        || !attendanceScenarioMatches({ ...seededSnapshot, attendance: [] }, seededSnapshot, { addedClients: [], attendance: setupRows, planned: setupPlanned })
        || fixtureTimes.length !== setupRows.length || fixtureTimes.some((row, index) =>
          (row.anticipated && setupRows[index].outcome !== 'excused_absence') || (!row.started && setupRows[index].outcome !== 'excused_absence')
          || new Date(row.created).getTime() !== new Date(setupRows[index].createdAt).getTime()
          || (setupRows[index].cancelledAt && new Date(row.cancelled).getTime() !== new Date(setupRows[index].cancelledAt).getTime()))
        || seededSnapshot.rules.some((rule, index) =>
        new Date(rule.createdAt).getTime() !== new Date(setup.rules[index].createdAt ?? setup.createdAt).getTime()
        || (setup.rules[index].active === false && new Date(rule.deactivatedAt).getTime() !== new Date(setup.rules[index].deactivatedAt ?? setup.createdAt).getTime()))) throw new Error('setup state');
      previous = seededSnapshot;
    }
    for (const [index, turn] of scenario.turns.entries()) {
      if (interrupted) throw new Error('interrupted');
      stage = `turno ${index + 1}`;
      const attendanceExpected = turn.attendanceExpected && { ...turn.attendanceExpected,
        attendance: turn.attendanceExpected.attendance.map((entry) => ({ ...entry, lessonDate: relativeDate(entry.lessonDate), time: laterValue(entry.time) })),
        planned: turn.attendanceExpected.planned?.map((entry) => ({ ...entry, lessonDate: relativeDate(entry.lessonDate), time: laterValue(entry.time) })) };
      const assignmentExpected = turn.assignmentExpected && { ...turn.assignmentExpected,
        assignments: turn.assignmentExpected.assignments.map((entry) => ({ ...entry, lessonDate: relativeDate(entry.lessonDate) })) };
      const expectedResponse = { ...turn.response, dates: turn.response.dates?.map(relativeDate), times: turn.response.times?.map(laterValue) };
      const aggregatesBefore = turn.sqlAggregate ? await aggregateCount() : 0;
      const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '999', changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: secrets['whatsapp-phone-number-id'] },
        // The WhatsApp profile name must never become the identity: the
        // registered name replaces it before Hermes.
        contacts: [{ wa_id: scenario.sender, profile: { name: scenario.profile } }],
        messages: [{ from: scenario.sender, id: `wamid.synthetic.${randomBytes(16).toString('hex')}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: laterValue(turn.message) } }],
      } }] }] });
      const signature = `sha256=${createHmac('sha256', secrets['whatsapp-app-secret']).update(payload).digest('hex')}`;
      stage = `turno ${index + 1}: webhook`;
      turnsRun++;
      const response = await fetch(gateway, { method: 'POST', body: payload, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature }, signal: AbortSignal.timeout(15_000) });
      if (response.status !== 200) throw new Error('webhook');
      stage = `turno ${index + 1}: attesa risposta`;
      outcome = 'timeout';
      databaseOk = null;
      let incoming;
      for (let i = 0; i < 180 && !interrupted; i++) {
        const entries = await (await fetch(observations, { signal: AbortSignal.timeout(15_000) })).json();
        if (entries.some((item) => hasHomeChannelNotice(item.text))) throw new Error('home channel notice');
        if (entries.length > count) {
          const newEntries = entries.slice(count);
          count = entries.length;
          if (newEntries.some((item) => item.to !== scenario.sender)) throw new Error('unexpected recipient');
          incoming = newEntries.filter((item) => item.text.trim());
          if (incoming.length) break;
        }
        await delay(1000);
      }
      if (!incoming?.length || incoming.some((item) => item.to !== scenario.sender)) throw new Error('response timeout');
      await delay(2000);
      const allEntries = await (await fetch(observations, { signal: AbortSignal.timeout(15_000) })).json();
      if (allEntries.some((item) => hasHomeChannelNotice(item.text))) throw new Error('home channel notice');
      const laterEntries = allEntries.slice(count);
      if (laterEntries.some((item) => item.to !== scenario.sender)) throw new Error('unexpected recipient');
      incoming.push(...laterEntries.filter((item) => item.text.trim()));
      count = allEntries.length;
      const text = incoming.map((item) => item.text).join(' ');
      // Always evaluate the database, including when a lexical response check
      // fails. Diagnostics contain only booleans and synthetic record counts.
      stage = `turno ${index + 1}: lettura database`;
      outcome = 'infrastructure';
      const current = await snapshot();
      if (diagnostics) {
        console.error(`Diagnostica mirata turno ${index + 1}: ${JSON.stringify({ model: diagnosticModelEvents, response: diagnoseResponse(text, expectedResponse) })}`);
      }
      const historyOk = historyPreserved(previous, current);
      const stateOk = assignmentExpected ? !!seededSnapshot && assignmentScenarioMatches(seededSnapshot, current, assignmentExpected)
        : turn.teacherExpected ? teacherScenarioMatches(current, turn.teacherExpected, scenario.sender, registeredName)
          : attendanceExpected ? !!seededSnapshot && attendanceScenarioMatches(seededSnapshot, current, attendanceExpected)
            : turn.unchanged ? !!seededSnapshot && snapshotsMatch(seededSnapshot, current) : stateMatches(current, turn.expected);
      databaseOk = historyOk && stateOk;
      const responseOk = responseMatches(text, expectedResponse);
      const aggregateOk = !turn.sqlAggregate || await aggregateCount() > aggregatesBefore;
      const turnResult = turnOutcome({ response: responseOk, aggregate: aggregateOk, database: databaseOk });
      turnOutcomes.push(turnResult);
      stage = `turno ${index + 1}: contenuto risposta`;
      if (!responseOk) {
        const normalized = text.toLocaleLowerCase('it-IT');
        const flags = [
          `storico ${historyOk ? 'conservato' : 'alterato'}`, `stato database ${stateOk ? 'conforme' : 'difforme'}`,
          `indicazioni ${current.teacherAssignments.length}`, `insegnanti ${current.teachers.length}`,
          /errore|error|failed|fallit|impossibil|unable|sorry/.test(normalized) ? 'errore segnalato' : 'nessun errore riconosciuto',
          turn.response.contains.every((word) => normalized.includes(word.toLocaleLowerCase('it-IT'))) ? 'nomi presenti' : 'nomi mancanti',
          responseMatches(text, { contains: [], times: expectedResponse.times }) ? 'orari presenti' : 'orari mancanti',
          responseMatches(text, { contains: [], anyOf: turn.response.anyOf }) ? 'alternative presenti' : 'alternative mancanti',
          responseMatches(text, { contains: [], excludes: turn.response.excludes }) ? 'esclusioni rispettate' : `esclusioni violate ${turn.response.excludes.map((word, index) => normalized.includes(word.toLocaleLowerCase('it-IT')) ? index + 1 : 0).filter(Boolean).join('/')}`,
          responseMatches(text, { contains: [], question: turn.response.question }) ? 'requisito domanda rispettato' : 'requisito domanda non rispettato',
          responseMatches(text, { contains: [], groups: turn.response.groups }) ? 'raggruppamenti presenti' : 'raggruppamenti mancanti',
          responseMatches(text, { contains: [], dayGroups: turn.response.dayGroups }) ? 'giorni associati' : 'associazioni giorno mancanti',
          responseMatches(text, { contains: [], date: expectedResponse.date, dates: expectedResponse.dates }) ? 'date riconosciute' : 'date non riconosciute',
          ...(expectedResponse.dates ?? []).map((date, index) => {
            const [year, month, day] = date.split('-').map(Number);
            const months = ['', 'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
            const dayFound = new RegExp(`(?<!\\d)0?${day}(?!\\d)`).test(text);
            const monthFound = normalized.includes(months[month]) || new RegExp(`(?<!\\d)0?${month}(?!\\d)`).test(text);
            const ordinal = new RegExp(`(?<!\\d)0?${day}[°º]`).test(text);
            const abbreviated = new RegExp(`(?<!\\d)0?${day}\\s+${months[month].slice(0, 3)}\\b`).test(normalized);
            const numeric = new RegExp(`(?<!\\d)0?${day}[/.-]0?${month}(?!\\d)`).test(text);
            const shifted = (days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
            const adjacent = [-1, 1].some((days) => responseMatches(text, { contains: [], dates: [shifted(days)] }));
            return `data ${index + 1}: giorno ${dayFound ? 'presente' : 'assente'}, mese ${monthFound ? 'presente' : 'assente'}, anno ${normalized.includes(String(year)) ? 'presente' : 'assente'}, ordinale ${ordinal ? 'sì' : 'no'}, mese abbreviato ${abbreviated ? 'sì' : 'no'}, giorno/mese numerici ${numeric ? 'sì' : 'no'}, data adiacente ${adjacent ? 'sì' : 'no'}`;
          }),
          // Offsets in days from the first expected date of other recognized
          // dates nearby: they reveal a shifted period without printing text.
          ...((expectedResponse.dates ?? []).length ? [(() => {
            const expectedDates = [...expectedResponse.dates].sort();
            const first = Date.parse(`${expectedDates[0]}T00:00:00Z`);
            const offsets = [];
            for (let offset = -10; offset <= 17; offset++) {
              const candidate = new Date(first + offset * 86_400_000).toISOString().slice(0, 10);
              if (!expectedDates.includes(candidate) && responseMatches(text, { contains: [], dates: [candidate] })) offsets.push(offset > 0 ? `+${offset}` : String(offset));
            }
            return `date non attese riconosciute (giorni dalla prima attesa): ${offsets.join('/') || 'nessuna'}`;
          })()] : []),
          // Teachers of the fixtures by position only: no names are printed.
          ...(scenario.setup?.teachers ?? []).map((person, index) => `insegnante ${index + 1} ${normalized.includes(person.firstName.toLocaleLowerCase('it-IT')) ? 'citato' : 'non citato'}`),
          ...(turn.response.counts ?? []).map((item, index) => {
            const positions = item.labels.map((label) => normalized.indexOf(label.toLocaleLowerCase('it-IT'))).filter((position) => position >= 0);
            const numbers = [...text.matchAll(new RegExp(`(?<!\\d)${item.value}(?!\\d)`, 'g'))].map((match) => match.index);
            const distance = positions.length && numbers.length ? Math.min(...positions.flatMap((position) => numbers.map((number) => Math.abs(number - position)))) : -1;
            const bounded = new RegExp(`\\b${item.value}\\b`).test(text);
            return `conteggio ${index + 1} ${responseMatches(text, { contains: [], counts: [item] }) ? 'riconosciuto' : 'non riconosciuto'}, etichetta ${positions.length ? 'presente' : 'assente'}, cifra ${numbers.length ? 'presente' : 'assente'}, parola numerica ${bounded ? 'presente' : 'assente'}, distanza minima ${distance}`;
          }),
          /altro|altra|aiut|ulterior|aggiung|serv/i.test(text) ? 'possibile domanda accessoria' : 'nessuna domanda accessoria riconosciuta',
          /registr|salvat|inser|proced/i.test(text) ? 'menzione registrazione' : 'nessuna menzione registrazione',
          /fuori programma|fuori dalla pianificazione|nessuna regola|senza regola|non programm|non pianificat|non attes|non previst/i.test(text) ? 'possibile indicazione non atteso' : 'nessuna indicazione non atteso riconosciuta',
          /api|model|modello|provider|openrouter|credit|quota|limit/i.test(text) ? 'menzione servizio/modello' : 'nessuna menzione servizio/modello',
          /conferm|ambigu|manc|precis|chied|quale|qual è/i.test(text) ? 'possibile richiesta chiarimento' : 'nessun chiarimento riconosciuto',
          /prima|dopo|inizio|inizi|futur/i.test(text) ? 'riferimento temporale riconosciuto' : 'nessun riferimento temporale riconosciuto',
          /non posso|impossibil|non si può|non si possono|non è possibile/i.test(text) ? 'rifiuto riconosciuto' : 'nessun rifiuto riconosciuto',
          /database|sql|strument|tool|dati/i.test(text) ? 'menzione dati/tool' : 'nessuna menzione dati/tool',
          ...[['sessione', /session/i], ['accesso', /access|auth|permiss/i], ['canale', /whatsapp|gateway|hermes/i], ['avviso', /warn|attenz|⚠/i], ['token', /token|chiave|key/i], ['configurazione', /configur|setup|install/i]].filter(([, pattern]) => pattern.test(text)).map(([label]) => `categoria ${label}`),
          /^(?:ciao|salve|buongiorno|hello|hi)\b/i.test(text.trim()) ? 'saluto iniziale' : 'senza saluto iniziale',
          `lunghezza ${text.length}`,
          `clienti ${Number((await client.query('SELECT count(*) FROM app.clients')).rows[0].count)}`,
          `regole ${Number((await client.query('SELECT count(*) FROM app.training_rules')).rows[0].count)}`,
        ];
        console.error(`Diagnostica sintetica: ${flags.join(', ')}.`);
        // By default the first text error stops the scenario, whatever the state
        // of the database; with the option only an error of the text alone does not.
        if (!scenarioContinues(turnResult, continueText)) {
          outcome = continueText ? turnResult : 'response';
          if (outcome === 'database') stage = `turno ${index + 1}: stato database`;
          if (outcome === 'aggregate') stage = `turno ${index + 1}: aggregazione SQL`;
          throw new Error('response mismatch');
        }
      }
      stage = `turno ${index + 1}: aggregazione SQL`;
      outcome = 'aggregate';
      if (!aggregateOk) throw new Error('no aggregate query');
      stage = `turno ${index + 1}: stato database`;
      outcome = 'database';
      if (!historyOk || !stateOk) {
        const assignments = current.teacherAssignments;
        console.error(`Indicazioni sintetiche: totali ${assignments.length}, valide ${assignments.filter((row) => !row.cancelledAt).length}, annullate ${assignments.filter((row) => row.cancelledAt).length}.`);
        const rows = current.attendance ?? [];
        console.error(`Diagnostica sintetica database: storico ${historyOk ? 'conservato' : 'alterato'}, stato ${stateOk ? 'conforme' : 'difforme'}, clienti ${current.clients.length}, regole clienti ${current.rules.length}, registrazioni ${rows.length}, annullate ${rows.filter((row) => row.cancelledAt).length}, presenze ${rows.filter((row) => row.outcome === 'present').length}, partecipazioni previste ${current.planned.length}, previste annullate ${current.planned.filter((row) => row.cancelledAt).length}, insegnanti ${current.teachers.length}, regole insegnanti ${current.teacherRules.length}.`);
        console.error(`Indicatori sintetici risposta: domanda ${/[?？]/.test(text) ? 'sì' : 'no'}, conferma ${/conferm/i.test(text) ? 'sì' : 'no'}, errore ${/errore|fallit|impossibil/i.test(text) ? 'sì' : 'no'}.`);
        throw new Error('database mismatch');
      }
      previous = current;
      outcome = 'infrastructure';
    }
    const textError = firstTextError(turnOutcomes);
    if (textError !== null) {
      stage = `turno ${textError}: contenuto risposta`;
      outcome = 'response';
      throw new Error('response mismatch');
    }
    outcome = 'ok';
    console.log(`${scenario.id}: OK`);
  } catch (error) {
    failed = true;
    if (typeof error?.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code)) console.error(`Codice SQL sintetico: ${error.code}.`);
    if (stage === 'avvio gateway e sostituti') {
      try {
        for (const line of compose('ps', '--all', '--format', 'json').trim().split('\n').filter(Boolean)) {
          const row = JSON.parse(line);
          if (['postgres', 'author-broker', 'hermes', 'model-proxy', 'meta-stub'].includes(row.Service)) {
            const state = ['running', 'exited', 'created', 'restarting'].includes(row.State) ? row.State : 'other';
            const health = ['healthy', 'unhealthy', 'starting'].includes(row.Health) ? row.Health : 'none';
            console.error(`Servizio ${row.Service}: ${state}, ${health}.`);
          }
        }
      } catch { console.error('Stato sintetico dei servizi non disponibile.'); }
    }
    console.error(`${scenario.id}: ERRORE (${stage}); nessun dettaglio sensibile viene stampato.`);
    console.error(`Proxy OpenRouter: richieste ${proxyStats.requests}, rifiutate ${proxyStats.denied}, risposte ${proxyStats.completed}, errori ${proxyStats.failures}, ultimo HTTP ${proxyStats.status}.`);
  } finally {
    // Let auxiliary requests such as the title finish and report their cost.
    for (let i = 0; i < 20 && inFlight > 0 && !interrupted; i++) await delay(1000);
    if (client) await client.end().catch(() => { cleanupFailed = true; });
    if (broker) await broker.end().catch(() => { cleanupFailed = true; });
    if (proxy?.listening) await new Promise((resolveClose) => proxy.close((error) => { if (error) cleanupFailed = true; resolveClose(); }));
    if (composeReady) {
      try { compose('down', '--volumes', '--remove-orphans'); } catch { cleanupFailed = true; }
    }
    // Both images built for this random project only (Hermes and PostgreSQL).
    for (const name of [`${project}-hermes`, `${project}-postgres`]) {
      const existing = spawnSync('docker', ['image', 'inspect', name], { env, stdio: 'ignore', timeout: 60_000 });
      if (existing.error) cleanupFailed = true;
      if (existing.status === 0) {
        const image = spawnSync('docker', ['image', 'rm', name], { env, stdio: 'ignore', timeout: 60_000 });
        if (image.error || image.status !== 0) cleanupFailed = true;
      }
    }
    await rm(directory, { recursive: true, force: true }).catch(() => { cleanupFailed = true; });
    if (cleanupFailed) {
      failed = true;
      console.error(`${scenario.id}: pulizia incompleta; controllare le risorse Docker del progetto ${project}.`);
    }
    // Requests cut off by the teardown stay without a reported cost.
    totals.unreported += inFlight;
    totals.requests += inFlight;
    if (outcome !== 'ok' && (interrupted || budgetStopped)) outcome = budgetStopped ? 'budget' : creditStopped ? 'credit' : 'interrupted';
    // A turn that started but was not evaluated keeps the reason.
    if (turnsRun > turnOutcomes.length) turnOutcomes.push(outcome);
    if (continueText) console.log(`${scenario.id}: turni ${turnOutcomes.join(', ') || 'nessuno'}.`);
    runTotals.scenarios++;
    if (outcome === 'ok') runTotals.ok++;
    runTotals.turns += turnsRun;
    runTotals.cost += totals.reportedCost;
    runTotals.requests += totals.requests;
    runTotals.unreported += totals.unreported;
    if (resultsFile) {
      const line = { run: runId, startedAt: new Date(startedAt).toISOString(), seconds: Math.round((Date.now() - startedAt) / 1000), model, effort,
        scenario: scenario.id, outcome, stage, databaseOk, turns: scenario.turns.length, turnsRun, turnOutcomes, httpErrors, cost: completeCost(totals), usage: totals };
      await appendFile(resultsFile, `${JSON.stringify(line)}\n`, { mode: 0o600 }).catch(() => {
        failed = true;
        interrupted = true;
        console.error('Risultati non registrati: prova interrotta.');
      });
    }
  }
}
console.log(`Modello ${model}, thinking ${effort}: scenari superati ${runTotals.ok}/${runTotals.scenarios}, turni ${runTotals.turns}, richieste ${runTotals.requests}, costo riportato da OpenRouter ${runTotals.cost.toFixed(6)} USD${runTotals.unreported ? ` (parziale: ${runTotals.unreported} richieste senza costo riportato)` : ''}.`);
if (budgetStopped) {
  failed = true;
  console.error('Budget raggiunto: prova fermata.');
}
if (creditStopped) console.error('Credito OpenRouter insufficiente (HTTP 402): prova fermata.');
if (interrupted) {
  failed = true;
  console.error('Prova interrotta.');
}
if (failed) process.exitCode = 1;
