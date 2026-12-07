import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Same Docker as production (29.9.2).
const dindImage = 'docker:29.9.2-dind@sha256:9e79b879b177fbd72c34376a3dd3d91747da5db49e1f560f76aea59561471977';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// BUG-004: a host reboot unmounts the image snapshots behind `type: image`
// mounts, and Docker cannot resolve them again when the restart policy starts
// the existing containers. Restarting a Docker-in-Docker container reproduces
// that: its daemon stops the containers, every mount of its namespace is gone
// and the new daemon starts the same containers from the same storage.
test('production stack restarts healthy by itself after a simulated host reboot', { timeout: 1_800_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pilates-reboot-test-'));
  const project = `pilates-reboot-${randomBytes(8).toString('hex')}`;
  const hermes = `${project}-published-hermes`;
  const postgres = `${project}-published-postgres`;
  const grafana = `${project}-published-grafana`;
  const dind = `${project}-dind`;
  const databasePassword = randomBytes(32).toString('hex');
  const secrets: Record<string, string> = {
    'db-admin': randomBytes(32).toString('hex'),
    'db-migrator': databasePassword,
    'db-agent': randomBytes(32).toString('hex'),
    'db-broker': randomBytes(32).toString('hex'), 'db-grafana': randomBytes(32).toString('hex'),
    'grafana-admin-password': `Synthetic-${randomBytes(12).toString('hex')}`,
    'bridge-token': randomBytes(32).toString('hex'),
    'openrouter-key': 'synthetic-model-token',
    'whatsapp-access-token': 'synthetic-access-token',
    'whatsapp-app-secret': 'synthetic-app-secret',
    'whatsapp-verify-token': 'synthetic-verify-token',
    'whatsapp-manager-phone': '+15555550103',
    'whatsapp-phone-number-id': '123456789012346',
  };
  // Synthetic address of the Tailscale range: the inner host loses it at restart,
  // as a server whose Docker starts before Tailscale (TEC-061).
  const tailscale = '100.64.0.10';
  const environment = {
    COMPOSE_ENV_FILES: '/dev/null',
    SECRETS_DIR: '/work',
    POSTGRES_PORT: '5432',
    WHATSAPP_WEBHOOK_PORT: '18090',
    WHATSAPP_WEBHOOK_PATH: '/webhooks/whatsapp',
    PILATES_MODEL: 'synthetic/test-model',
    PILATES_HERMES_IMAGE: hermes,
    PILATES_POSTGRES_IMAGE: postgres,
    PILATES_GRAFANA_IMAGE: grafana,
    GRAFANA_PORT: '13100',
    GRAFANA_TAILSCALE_ADDRESS: tailscale,
  };
  const inner = (...args: string[]) => execFileSync('docker', ['exec', dind, 'docker', ...args], { encoding: 'utf8', stdio: 'pipe', timeout: 240_000 });
  const compose = (...args: string[]) => execFileSync('docker', ['exec', '-w', '/work',
    ...Object.entries(environment).flatMap(([name, value]) => ['-e', `${name}=${value}`]),
    dind, 'docker', 'compose', '-p', project, '-f', 'compose.yaml', '-f', 'compose.tailscale.yaml', '-f', 'override.yaml', ...args], { encoding: 'utf8', stdio: 'pipe', timeout: 240_000 });
  const waitForDaemon = async () => {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try { inner('info'); return; } catch { await sleep(1_000); }
    }
    assert.fail('inner Docker daemon did not start');
  };
  const state = (id: string) => inner('inspect', '--format', '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}} {{.Image}}', id).trim();
  try {
    await Promise.all(Object.entries(secrets).map(([name, value]) => writeFile(join(directory, name), value, { mode: 0o600 })));
    execFileSync('docker', ['build', '-f', 'hermes/Dockerfile', '-t', hermes, '.'], { stdio: 'pipe', timeout: 600_000 });
    execFileSync('docker', ['build', '-f', 'db/Dockerfile', '-t', postgres, '.'], { stdio: 'pipe', timeout: 600_000 });
    execFileSync('docker', ['build', '-f', 'grafana/Dockerfile', '-t', grafana, '.'], { stdio: 'pipe', timeout: 600_000 });
    await copyFile('compose.yaml', join(directory, 'compose.yaml'));
    await copyFile('compose.tailscale.yaml', join(directory, 'compose.tailscale.yaml'));
    await copyFile('integration/model_stub.py', join(directory, 'model_stub.py'));
    // The database port is published on the inner host only to apply the migrations.
    await writeFile(join(directory, 'override.yaml'), `services:\n  postgres:\n    ports: !override\n      - "0.0.0.0:5432:5432"\n  model-stub:\n    image: ${hermes}\n    entrypoint: ["/opt/hermes/.venv/bin/python", "/model_stub.py"]\n    volumes:\n      - ./model_stub.py:/model_stub.py:ro\n    logging:\n      driver: none\n    restart: unless-stopped\n  hermes:\n    environment:\n      OPENROUTER_BASE_URL: http://model-stub:8088/v1\n`);

    execFileSync('docker', ['run', '-d', '--privileged', '--name', dind, '--mount', `type=volume,source=${dind},target=/var/lib/docker`,
      // The DinD entrypoint mounts a tmpfs on /tmp, so the files go elsewhere.
      '--mount', `type=bind,source=${directory},target=/work`, dindImage], { stdio: 'pipe', timeout: 300_000 });
    await waitForDaemon();
    await new Promise<void>((resolve, reject) => {
      const save = spawn('docker', ['save', hermes, postgres, grafana], { stdio: ['ignore', 'pipe', 'ignore'] });
      const load = spawn('docker', ['exec', '-i', dind, 'docker', 'load', '-q'], { stdio: ['pipe', 'ignore', 'ignore'] });
      save.stdout.pipe(load.stdin);
      save.on('error', reject);
      load.on('error', reject);
      load.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`image load failed: ${code}`))));
    });

    compose('up', '-d', '--no-build', '--wait', 'postgres', 'model-stub');
    compose('run', '--rm', 'db-bootstrap');
    const host = execFileSync('docker', ['inspect', '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', dind], { encoding: 'utf8' }).trim();
    const url = new URL(`postgresql://${host}:5432/studio?schema=public`);
    url.username = 'studio_migrator';
    url.password = databasePassword;
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe', timeout: 120_000,
    });
    compose('up', '-d', '--no-build', '--wait', 'author-broker', 'hermes');
    // Grafana answers on loopback and on the Tailscale address, on no other one.
    const addAddress = () => execFileSync('docker', ['exec', dind, 'ip', 'addr', 'add', `${tailscale}/32`, 'dev', 'lo'], { stdio: 'pipe' });
    const reachable = (address: string) => {
      try {
        execFileSync('docker', ['exec', dind, 'wget', '-q', '-T', '5', '-O', '/dev/null', `http://${address}:13100/api/health`], { stdio: 'pipe', timeout: 30_000 });
        return true;
      } catch { return false; }
    };
    addAddress();
    compose('up', '-d', '--no-build', '--no-deps', '--wait', 'grafana');
    const grafanaId = compose('ps', '-q', 'grafana').trim();
    const checkGrafana = () => {
      assert.deepEqual(inner('port', grafanaId).trim().split('\n').sort(), [`3000/tcp -> ${tailscale}:13100`, '3000/tcp -> 127.0.0.1:13100'].sort());
      assert.deepEqual(['127.0.0.1', tailscale, host].map(reachable), [true, true, false]);
      const listening = execFileSync('docker', ['exec', dind, 'netstat', '-ltn'], { encoding: 'utf8' }).split('\n').map((line) => line.split(/\s+/)[3] ?? '').filter((local) => local.endsWith(':13100'));
      assert.deepEqual(listening.sort(), [`${tailscale}:13100`, '127.0.0.1:13100'].sort());
    };
    checkGrafana();

    const services = ['postgres', 'author-broker', 'hermes'];
    const ids = services.map((service) => compose('ps', '-q', service).trim());
    const before = ids.map(state);
    for (const value of before) assert.match(value, /^running healthy /);
    const mounts = JSON.parse(inner('inspect', '--format', '{{json .Mounts}}', ids[2])) as { Type: string }[];
    assert.deepEqual(mounts.filter((entry) => entry.Type === 'image'), []);
    // Control: a probe with an image subpath mount shows that the simulated
    // reboot reproduces the original failure.
    inner('run', '-d', '--name', 'image-mount-probe', '--restart', 'unless-stopped', '--entrypoint', 'sleep',
      '--mount', `type=image,source=${hermes},target=/probe/SOUL.md,image-subpath=opt/pilates/release/SOUL.md`, hermes, 'infinity');

    execFileSync('docker', ['restart', '--timeout', '60', dind], { stdio: 'pipe', timeout: 180_000 });
    await waitForDaemon();

    let after: string[] = [];
    for (let attempt = 0; attempt < 90; attempt += 1) {
      after = ids.map(state);
      if (after.every((value) => /^running healthy /.test(value))) break;
      await sleep(2_000);
    }
    // Same containers, same images, healthy without any operator command.
    assert.deepEqual(after, before);
    assert.deepEqual(services.map((service) => compose('ps', '-q', service).trim()), ids);
    // Without the Tailscale address only Grafana stays down, loopback included and
    // with no retry. Docker also detaches it from the Compose network: a plain start
    // would be healthy without ports, so the manual recovery reconnects it first.
    assert.match(inner('inspect', '--format', '{{.State.Status}} {{.State.Error}}', grafanaId), /^exited .*cannot assign requested address/);
    assert.equal(reachable('127.0.0.1'), false);
    addAddress();
    await sleep(15_000);
    assert.match(state(grafanaId), /^exited /);
    inner('network', 'connect', `${project}_default`, grafanaId);
    inner('start', grafanaId);
    for (let attempt = 0; attempt < 60 && !/^running healthy /.test(state(grafanaId)); attempt += 1) await sleep(2_000);
    assert.match(state(grafanaId), /^running healthy /);
    checkGrafana();
    // The dashboard database is reachable again.
    inner('exec', grafanaId, 'nc', '-z', '-w', '5', 'postgres', '5432');
    assert.deepEqual(ids.map(state), before);
    const probe = inner('inspect', '--format', '{{.State.Status}} {{.State.Error}}', 'image-mount-probe');
    assert.match(probe, /^exited cannot access path /);
    // The gateway still serves the release files of its own image.
    assert.equal(inner('exec', '--user', '10000:10000', ids[2], 'cat', '/opt/data/SOUL.md'), await readFile('hermes/SOUL.md', 'utf8'));
  } finally {
    try { execFileSync('docker', ['rm', '-f', '-v', dind], { stdio: 'ignore' }); } catch { /* best effort */ }
    try { execFileSync('docker', ['volume', 'rm', '-f', dind], { stdio: 'ignore' }); } catch { /* best effort */ }
    try { execFileSync('docker', ['image', 'rm', '-f', hermes, postgres, grafana], { stdio: 'ignore' }); } catch { /* best effort */ }
    await rm(directory, { recursive: true, force: true });
  }
});
