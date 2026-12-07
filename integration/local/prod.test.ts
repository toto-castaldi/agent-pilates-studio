import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const commit = 'a'.repeat(40);
const run = (args: string[], release = commit) => spawnSync('bash', ['scripts/prod.sh', ...args], {
  env: { ...process.env, PILATES_RELEASE: release, PILATES_HOME: '/nonexistent-synthetic-home' }, encoding: 'utf8',
});

test('production requires one canonical manager number and refuses the former identity files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pilates-prod-manager-'));
  const bin = join(directory, 'bin');
  const root = join(directory, 'production');
  await mkdir(bin);
  await mkdir(root);
  await writeFile(join(bin, 'docker'), '#!/bin/sh\n[ "$1" = version ] && { echo 29.0.0; exit 0; }\nexit 1\n', { mode: 0o755 });
  const invoke = (args: string[]) => spawnSync('bash', ['scripts/prod.sh', ...args], {
    env: { ...process.env, PILATES_RELEASE: commit, PILATES_HOME: root, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8',
  });
  try {
    const init = invoke(['init']);
    assert.equal(init.status, 0);
    // init asks for the manager number and creates no identity mapping.
    assert.match(init.stdout, /To provide: secrets\/whatsapp-manager-phone/);
    assert.doesNotMatch(init.stdout, /allowed-users|home-channel|teacher-links/);
    assert.deepEqual((await readdir(join(root, 'secrets'))).filter((name) => name.startsWith('whatsapp-')).sort(), []);
    // init asks for the Grafana admin password and generates the role password.
    assert.match(init.stdout, /To provide: secrets\/grafana-admin-password/);
    assert.match(await readFile(join(root, 'secrets/db-grafana'), 'utf8'), /^[0-9a-f]{64}\n$/);
    assert.match(await readFile(join(root, 'prod.env'), 'utf8'), /^GRAFANA_PORT=13100$/m);
    for (const name of ['openrouter-key', 'whatsapp-access-token', 'whatsapp-app-secret', 'whatsapp-verify-token', 'whatsapp-phone-number-id']) {
      await writeFile(join(root, 'secrets', name), 'synthetic\n', { mode: 0o600 });
    }
    const grafanaAdmin = join(root, 'secrets/grafana-admin-password');
    await writeFile(grafanaAdmin, 'synthetic-grafana-admin-password\n', { mode: 0o600 });
    const manager = join(root, 'secrets/whatsapp-manager-phone');
    // Secrets are checked before any release state or Docker operation.
    for (const value of ['15555550102\n', '+1 555 555 0102\n', '+15555550102\n+15555550103\n', 'gestore\n']) {
      await writeFile(manager, value, { mode: 0o600 });
      const result = invoke(['update', commit]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /manager phone must be one canonical international number/);
      assert.doesNotMatch(result.stdout + result.stderr, /5555550/);
    }
    await writeFile(manager, '+15555550102\n', { mode: 0o600 });
    // The Grafana admin password is validated before any Docker operation and never printed.
    for (const value of ['synthetic-short\n', 'synthetic grafana with spaces\n', 'synthetic-grafana-one\nsynthetic-grafana-two\n']) {
      await writeFile(grafanaAdmin, value, { mode: 0o600 });
      const result = invoke(['update', commit]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Grafana admin password must be one line/);
      assert.doesNotMatch(result.stdout + result.stderr, /synthetic-|synthetic grafana/);
    }
    await writeFile(grafanaAdmin, 'synthetic-grafana-admin-password\n', { mode: 0o600 });
    // Regression (US-020): an installation from before Grafana has no db-grafana.
    // update creates it privately before the checks; other secrets never rotate
    // and an existing db-grafana is never overwritten.
    const internal = ['db-admin', 'db-migrator', 'db-agent', 'db-broker', 'bridge-token'];
    const internalBefore = await Promise.all(internal.map((name) => readFile(join(root, 'secrets', name), 'utf8')));
    await rm(join(root, 'secrets/db-grafana'));
    const upgraded = invoke(['update', commit]);
    assert.notEqual(upgraded.status, 0, 'the synthetic Docker stops the update later');
    assert.doesNotMatch(upgraded.stderr, /db-grafana|Grafana admin password/);
    const generated = await readFile(join(root, 'secrets/db-grafana'), 'utf8');
    assert.match(generated, /^[0-9a-f]{64}\n$/);
    assert.equal((await stat(join(root, 'secrets/db-grafana'))).mode & 0o077, 0);
    assert.deepEqual(await Promise.all(internal.map((name) => readFile(join(root, 'secrets', name), 'utf8'))), internalBefore);
    invoke(['update', commit]);
    assert.equal(await readFile(join(root, 'secrets/db-grafana'), 'utf8'), generated);
    for (const name of ['whatsapp-allowed-users', 'whatsapp-home-channel', 'whatsapp-teacher-links']) {
      await writeFile(join(root, 'secrets', name), '15555550102\n', { mode: 0o600 });
      const result = invoke(['update', commit]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, new RegExp(`Obsolete identity file present: remove secrets/${name}`));
      assert.doesNotMatch(result.stdout + result.stderr, /5555550/);
      await rm(join(root, 'secrets', name));
    }
    // The reasoning effort is accepted in prod.env and validated before Docker.
    const settings = await readFile(join(root, 'prod.env'), 'utf8');
    for (const value of ['', 'HIGH', 'synthetic-private-level']) {
      await writeFile(join(root, 'prod.env'), `${settings}PILATES_REASONING_EFFORT=${value}\n`, { mode: 0o600 });
      const result = invoke(['update', commit]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /PILATES_REASONING_EFFORT must be one of: none, minimal, low, medium, high, xhigh, max, ultra/);
      assert.doesNotMatch(result.stdout + result.stderr, /synthetic-private/);
    }
    await writeFile(join(root, 'prod.env'), `${settings}PILATES_MODEL=synthetic/test-model\nPILATES_REASONING_EFFORT=high\n`, { mode: 0o600 });
    const upgrade = invoke(['update', commit]);
    assert.notEqual(upgrade.status, 0);
    assert.match(upgrade.stderr, /No installed release/);
    assert.doesNotMatch(upgrade.stdout + upgrade.stderr, /5555550/);
    // The Tailscale address is validated before Docker and never printed (TEC-061).
    for (const value of ['', '0.0.0.0', '192.168.1.10', '100.128.0.1', '100.64.0.10:80', 'synthetic-private-host']) {
      await writeFile(join(root, 'prod.env'), `${settings}GRAFANA_TAILSCALE_ADDRESS=${value}\n`, { mode: 0o600 });
      const result = invoke(['update', commit]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /GRAFANA_TAILSCALE_ADDRESS must be an IPv4 address of the Tailscale network/);
      if (value) assert.ok(!(result.stdout + result.stderr).includes(value));
    }
    await writeFile(join(root, 'prod.env'), `${settings}GRAFANA_TAILSCALE_ADDRESS=100.64.0.10\n`, { mode: 0o600 });
    assert.match(invoke(['update', commit]).stderr, /No installed release/);
    await writeFile(join(root, 'prod.env'), settings, { mode: 0o600 });
    const missingNext = invoke(['manager-transfer']);
    assert.notEqual(missingNext.status, 0);
    assert.match(missingNext.stderr, /manager-next-phone file is required/);
    assert.doesNotMatch(missingNext.stdout + missingNext.stderr, /5555550/);
    await writeFile(join(root, 'secrets/manager-next-phone'), '+15555550199\n', { mode: 0o644 });
    const insecureNext = invoke(['manager-renumber']);
    assert.notEqual(insecureNext.status, 0);
    assert.match(insecureNext.stderr, /manager-next-phone has insecure permissions/);
    assert.doesNotMatch(insecureNext.stdout + insecureNext.stderr, /5555550/);
    await rm(join(root, 'secrets/manager-next-phone'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the Tailscale address adds its Compose file only when configured and present on the server', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pilates-prod-tailscale-'));
  const bin = join(directory, 'bin');
  const root = join(directory, 'production');
  const calls = join(directory, 'calls');
  await mkdir(bin);
  await mkdir(root);
  // Pulls and the host address listing succeed; the first mutating command fails.
  await writeFile(join(bin, 'docker'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_CALLS"
case "$*" in
  version*) echo 29.0.0 ;;
  *' pull '*|pull*) ;;
  'run --rm --network host --entrypoint ip '*) echo '2: tailscale0    inet '"$FAKE_ADDRESS"'/32 scope global tailscale0' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  const invoke = async (command: string, address: string, inherited = '') => {
    await writeFile(calls, '');
    const result = spawnSync('bash', ['scripts/prod.sh', command, ...(command === 'init' ? [] : [commit])], {
      env: { ...process.env, PILATES_RELEASE: commit, PILATES_HOME: root, PATH: `${bin}:${process.env.PATH}`, FAKE_CALLS: calls, FAKE_ADDRESS: address, GRAFANA_TAILSCALE_ADDRESS: inherited }, encoding: 'utf8',
    });
    return { result, log: await readFile(calls, 'utf8') };
  };
  try {
    assert.equal((await invoke('init', '')).result.status, 0);
    for (const name of ['openrouter-key', 'whatsapp-access-token', 'whatsapp-app-secret', 'whatsapp-verify-token', 'whatsapp-phone-number-id', 'grafana-admin-password']) {
      await writeFile(join(root, 'secrets', name), 'synthetic-value-of-test\n', { mode: 0o600 });
    }
    await writeFile(join(root, 'secrets/whatsapp-manager-phone'), '+15555550102\n', { mode: 0o600 });
    await writeFile(join(root, 'state/release'), `${commit}\n`);
    const settings = await readFile(join(root, 'prod.env'), 'utf8');
    // Without the key, not even an inherited variable publishes beyond loopback.
    const plain = await invoke('update', '100.64.0.10', '100.64.0.10');
    assert.doesNotMatch(plain.log, /compose\.tailscale\.yaml|--entrypoint ip/);
    assert.match(plain.log, /compose\.yaml .* kill -s SIGKILL hermes/);
    await writeFile(join(root, 'prod.env'), `${settings}GRAFANA_TAILSCALE_ADDRESS=100.64.0.10\n`, { mode: 0o600 });
    // Absent from the server (also as a prefix of another one): nothing is stopped.
    for (const address of ['100.64.0.11', '100.64.0.101', '1100.64.0.10']) {
      const absent = await invoke('update', address);
      assert.notEqual(absent.result.status, 0);
      assert.match(absent.result.stderr, /not an address of this server/);
      assert.doesNotMatch(absent.log, / kill | stop /);
      assert.doesNotMatch(absent.result.stdout + absent.result.stderr, /100\.64/);
    }
    const present = await invoke('update', '100.64.0.10');
    assert.match(present.log, new RegExp(`--entrypoint ip \\S+/ops:${commit} -4 -o addr show`));
    assert.match(present.log, /-f \S+\/compose\.yaml -f \S+\/compose\.tailscale\.yaml -p agent-pilates-prod kill -s SIGKILL hermes/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('production commands refuse a missing or mismatched commit before reaching Docker', () => {
  assert.notEqual(run([]).status, 0);
  for (const args of [['install'], ['update'], ['backup-hot'], ['rollback', '/synthetic-backup'], ['install', 'main'], ['update', 'abc123'], ['backup-hot', 'main']]) {
    const result = run(args);
    assert.notEqual(result.status, 0, args.join(' '));
    assert.doesNotMatch(result.stderr, /Docker/);
  }
  const mismatch = run(['update', commit], 'b'.repeat(40));
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /same commit/);
  const hotMismatch = run(['backup-hot', commit], 'b'.repeat(40));
  assert.notEqual(hotMismatch.status, 0);
  assert.match(hotMismatch.stderr, /same commit/);
});

test('hot backup keeps failures private, never stops services and is rejected by rollback', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pilates-hot-local-'));
  const root = join(directory, 'production');
  const bin = join(directory, 'bin');
  const calls = join(directory, 'docker-calls');
  const raw = 'synthetic-private-tool-output';
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, 'backups'), { mode: 0o700 });
  await mkdir(bin);
  await writeFile(join(root, 'prod.env'), 'POSTGRES_PORT=55433\nWHATSAPP_WEBHOOK_PORT=18190\n', { mode: 0o600 });
  await writeFile(join(bin, 'docker'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_CALLS"
case "$1" in
  version) printf '29.0.0\\n' ;;
  inspect)
    if [[ $FAKE_FAILURE == inspect ]]; then echo ${raw} >&2; exit 9; fi
    echo healthy ;;
  compose)
    case " $* " in
      *' ps -q --status running postgres '*)
        if [[ $FAKE_FAILURE == ps ]]; then echo ${raw} >&2; exit 9; fi
        echo synthetic-postgres ;;
      *' exec -T --interactive=false postgres pg_dump '*)
        echo ${raw}
        echo ${raw} >&2
        [[ $FAKE_FAILURE != dump ]] || exit 9 ;;
      *) echo ${raw} >&2; exit 9 ;;
    esac ;;
  *) echo ${raw} >&2; exit 9 ;;
esac
`, { mode: 0o755 });
  await writeFile(join(bin, 'sha256sum'), `#!/usr/bin/env bash
if [[ $FAKE_FAILURE == checksum ]]; then echo ${raw} >&2; exit 9; fi
exec /usr/bin/sha256sum "$@"
`, { mode: 0o755 });
  for (const tool of ['chown', 'mv']) {
    await writeFile(join(bin, tool), `#!/usr/bin/env bash
if [[ $FAKE_FAILURE == ${tool} ]]; then echo ${raw} >&2; exit 9; fi
exec /usr/bin/${tool} "$@"
`, { mode: 0o755 });
  }
  const env = {
    ...process.env, PILATES_HOME: root, PILATES_PROJECT: 'pilates-synthetic', PILATES_RELEASE: commit,
    COMPOSE_ENV_FILES: '/dev/null', FAKE_CALLS: calls, PATH: `${bin}:${process.env.PATH}`,
  };
  const invoke = (args: string[], failure = '') => spawnSync('bash', ['scripts/prod.sh', ...args], {
    env: { ...env, FAKE_FAILURE: failure }, encoding: 'utf8',
  });
  const directories = async () => (await readdir(join(root, 'backups'))).sort();
  const newDirectory = async (before: string[]) => {
    const added = (await directories()).filter((name) => !before.includes(name));
    assert.equal(added.length, 1);
    assert.match(added[0], /^hot-\d{8}T\d{6}Z-a{12}-[A-Za-z0-9]{8}$/);
    return join(root, 'backups', added[0]);
  };
  try {
    for (const failure of ['ps', 'inspect', 'dump', 'checksum', 'chown', 'mv']) {
      const before = await directories();
      const result = invoke(['backup-hot', commit], failure);
      assert.notEqual(result.status, 0, failure);
      assert.match(result.stderr, /Backup incomplete/);
      assert.doesNotMatch(result.stdout + result.stderr, new RegExp(raw));
      assert.doesNotMatch(result.stdout + result.stderr, /backup completed/i);
      const backup = await newDirectory(before);
      const files = await readdir(backup);
      assert.ok(files.includes('INCOMPLETE'));
      assert.ok(!files.includes('COMPLETE'));
      assert.equal((await stat(backup)).mode & 0o777, 0o700);
      for (const file of files) assert.equal((await stat(join(backup, file))).mode & 0o777, 0o600);
    }
    // If reporting completion fails, the marker is reverted before exit.
    const outputBefore = await directories();
    const full = openSync('/dev/full', 'w');
    try {
      const outputFailure = spawnSync('bash', ['scripts/prod.sh', 'backup-hot', commit], {
        env: { ...env, FAKE_FAILURE: '' }, encoding: 'utf8', stdio: ['ignore', full, 'pipe'],
      });
      assert.notEqual(outputFailure.status, 0);
      assert.match(outputFailure.stderr, /Backup incomplete/);
      const incomplete = await newDirectory(outputBefore);
      assert.ok((await readdir(incomplete)).includes('INCOMPLETE'));
      assert.ok(!(await readdir(incomplete)).includes('COMPLETE'));
    } finally {
      closeSync(full);
    }
    const before = await directories();
    const success = invoke(['backup-hot', commit]);
    assert.equal(success.status, 0, success.stderr);
    assert.doesNotMatch(success.stdout + success.stderr, new RegExp(raw));
    const backup = await newDirectory(before);
    assert.match(success.stdout, /Hot PostgreSQL backup completed/);
    assert.deepEqual((await readdir(backup)).sort(), ['COMPLETE', 'SHA256SUMS', 'postgres.dump']);
    assert.equal(await readFile(join(backup, 'COMPLETE'), 'utf8'), 'hot-postgres-v1\n');
    const dump = await readFile(join(backup, 'postgres.dump'));
    assert.equal(await readFile(join(backup, 'SHA256SUMS'), 'utf8'), `${createHash('sha256').update(dump).digest('hex')}  postgres.dump\n`);
    assert.equal((await stat(backup)).mode & 0o777, 0o700);
    for (const file of await readdir(backup)) assert.equal((await stat(join(backup, file))).mode & 0o777, 0o600);

    // Even a hot directory supplemented with a plausible Hermes archive and
    // checksum cannot pass the quiescent marker check, before any stop or pull.
    const tar = Buffer.from('synthetic-hermes-archive');
    await writeFile(join(backup, 'hermes.tar'), tar, { mode: 0o600 });
    await writeFile(join(backup, 'SHA256SUMS'), `${createHash('sha256').update(dump).digest('hex')}  postgres.dump\n${createHash('sha256').update(tar).digest('hex')}  hermes.tar\n`);
    const rollback = invoke(['rollback', backup, commit]);
    assert.notEqual(rollback.status, 0);
    assert.match(rollback.stderr, /completion marker is invalid/);
    const restore = spawnSync('bash', ['scripts/restore.sh', 'pilates-synthetic-restore', backup], { env, encoding: 'utf8' });
    assert.notEqual(restore.status, 0);
    assert.match(restore.stderr, /completion marker is invalid/);

    // A valid quiescent format reaches the later secret check; a corrupted
    // one is rejected before even contacting Docker or stopping anything.
    const quiescent = join(root, 'backups', 'quiescent-synthetic');
    await mkdir(quiescent, { mode: 0o700 });
    await mkdir(join(root, 'secrets'), { mode: 0o700 });
    await writeFile(join(quiescent, 'COMPLETE'), '1\n', { mode: 0o600 });
    await writeFile(join(quiescent, 'postgres.dump'), dump, { mode: 0o600 });
    await writeFile(join(quiescent, 'hermes.tar'), tar, { mode: 0o600 });
    await writeFile(join(quiescent, 'SHA256SUMS'), `${createHash('sha256').update(dump).digest('hex')}  postgres.dump\n${createHash('sha256').update(tar).digest('hex')}  hermes.tar\n`, { mode: 0o600 });
    const validFormat = invoke(['rollback', quiescent, commit]);
    assert.notEqual(validFormat.status, 0);
    assert.match(validFormat.stderr, /Secret is missing or empty: db-admin/);
    const callsBeforeCorruption = await readFile(calls, 'utf8');
    await writeFile(join(quiescent, 'hermes.tar'), 'synthetic-corruption');
    const corrupted = invoke(['rollback', quiescent, commit]);
    assert.notEqual(corrupted.status, 0);
    assert.match(corrupted.stderr, /checksum verification failed/);
    assert.equal(await readFile(calls, 'utf8'), callsBeforeCorruption);
    assert.doesNotMatch(callsBeforeCorruption, /\b(?:kill|stop|pull|up|down)\b/);

    await chmod(join(root, 'backups'), 0o755);
    const unsafeBefore = await directories();
    const unsafe = invoke(['backup-hot', commit]);
    assert.notEqual(unsafe.status, 0);
    assert.match(unsafe.stderr, /insecure permissions/);
    assert.deepEqual(await directories(), unsafeBefore);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
