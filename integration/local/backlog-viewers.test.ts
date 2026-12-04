import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

function blob(text: string): string {
  return createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex');
}

test('shared resources match the pinned v4.10.0 blobs, with only the agreed Pi refresh adaptation', () => {
  // Public template commit 556dd07d37db4c6bf330b1ed6ed4800716629f19 (tag v4.10.0), verified on 2026-12-04 for the template adoption;
  // files unchanged since v4.5.0 (12fb9bcd6741d03d9af1e123eb149cf240c364ee, TEC-058), v4.4.0 (2b7196651efa8b18c6c564b06e686a0ce54f8130, TEC-056), v4.3.0 (73f4dd3810a035b07e15197ebe00fa5cce4d2628, TEC-055), v4.2.0 (f8865eea054c12a801d98249e13e188bd5411260, TEC-054) or v4.0.0 (b642da351cc848df6af89242fd31872b80c38a66, TEC-048) keep their blobs.
  const hashes: Record<string, string> = {
    'docs/PROCESS.md': 'aa3d30cfa2b51bc4f7521ece200a584a2d3082dc',
    'docs/PROCESS-PARALLEL.md': '5e8f5b8403022222a94da0336cbc4196aaed31d4',
    'docs/process/backlog.md': '678b3b7c55d76a6124b22fcb46a0717c91c1ed84',
    'docs/process/docs.md': '8eeeade8783a51c1b9e778a904ce4b4473a27d4d',
    'docs/process/git.md': '568dd279891ada8c39dbcc581f962f14927563af',
    'docs/process/release.md': '818eea54ee078b64d5b49b4c9365a9114a923b14',
    '.agents/tools/backlog.py': 'c63bf5fcb4a24875f6b707c2aea3a657eaa53b53',
    '.claude/settings.json': '2606966b9d8d39bf155a1bc7cb2c5bd5f3c84768',
    '.pi/extensions/template-check/index.ts': '3d11519af02259a103c09fd1c3879368dea1b575',
    '.agents/skills/orchestrate/SKILL.md': '63f3b22cd1a1702c5a2754d2243779575cfb2143',
    '.agents/skills/orchestrate/herdr.md': '60f55fc8da4757b0cf6d371a11e9dcdaf2fc624a',
    '.agents/skills/orchestrate/claude-code.md': '2ade648fcad948b2dd3ec46f3ed05ca707ef2858',
    '.agents/skills/orchestrate/manual.md': '62431d3d14b222ff0dc0ce568782a4ef5ca70403',
    '.agents/skills/add-item/SKILL.md': 'e78d2340351a8a86b35ff2189957fac086bd7cf4',
    '.agents/skills/start-task/SKILL.md': 'de4a8c4d813c12e38b73caa8b21a44aca0d24674',
    '.agents/skills/finish-task/SKILL.md': '0fdacf56bd634c733ded04460f99a4598c0d4da1',
    '.agents/skills/close-version/SKILL.md': '7d56388793a752b651a31e7b5db5f616ae1770d0',
    '.agents/skills/kickoff/SKILL.md': 'a6c10154e5e00ddf7c0b569bcf0cf93bbebac9a2',
    '.agents/skills/update-template/SKILL.md': '34ffc9149d7770c5d5dc856154c30472dd7c7b3e',
    '.agents/skills/merge-task/SKILL.md': '057ee6140dd7bb4e67617642b9ee661be0979307',
    'docs/requirements/_TEMPLATE.md': '0a0a56f9453428e7e350baa7a4392609d6693a3d',
    'docs/design/_TEMPLATE.md': 'f166771727b13bb74dfdd78d2805ea9930862838',
    '.agents/skills/backlog-overlay/.claude-plugin/plugin.json': '0953298a0c504bbfc7c3bb4ab5757b566c08f77c',
    '.agents/skills/backlog-overlay/hooks/hooks.json': '5a63f649593a5d89af8775a8e3d12db0f0940b12',
    '.agents/skills/backlog-overlay/hooks/register.tsx': '46526f963298bb259797782b42a600d3ad63e541',
    '.agents/skills/backlog-overlay/types/index.d.ts': '76250db28756b38c5ee4cd09fd762ada62586c21',
  };
  for (const [path, expected] of Object.entries(hashes)) assert.equal(blob(readFileSync(path, 'utf8')), expected, path);
  const pi = readFileSync('.pi/extensions/backlog/index.ts', 'utf8');
  const adapted = '\t\t// Never break the overlay: it keeps showing what it has and reports the failure.\n\t\tif (!isClosed()) overlay.setFetchState("failed");';
  assert.equal(pi.split(adapted).length, 2);
  assert.equal(blob(pi.replace(adapted, '\t\t// Never break the overlay: it keeps showing what it has.')), '94f56b3240e57254aca488c780ccd03b195732fb');
});

test('Claude backlog is a project plugin, not a new skill, and both viewers only delegate Git resolution to the CLI', () => {
  const root = '.agents/skills/backlog-overlay';
  assert.equal(existsSync(join(root, 'SKILL.md')), false);
  assert.equal(readlinkSync('.claude/skills'), '../.agents/skills');
  const skills = readdirSync('.agents/skills').filter((name) => existsSync(join('.agents/skills', name, 'SKILL.md')));
  assert.ok(!skills.includes('backlog-overlay'));
  const manifest = JSON.parse(readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'backlog-overlay');
  assert.equal(manifest.types, './types/index.d.ts');
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'hooks/hooks.json'), 'utf8')), { modules: ['./register.tsx'] });
  const claude = readFileSync(join(root, 'hooks/register.tsx'), 'utf8');
  const pi = readFileSync('.pi/extensions/backlog/index.ts', 'utf8');
  for (const source of [claude, pi]) {
    assert.ok(source.includes('--branches'));
    assert.ok(source.includes('--no-fetch'));
    assert.doesNotMatch(source, /function (?:git|mergeTargets|itemBranches)|ITEM_BRANCH/);
    assert.doesNotMatch(source, /(?:execFile(?:Sync)?|process\.run)\(\s*(?:\[\s*)?["']git["']/);
  }
  assert.ok(claude.includes("name: 'backlog'"));
  assert.ok(claude.includes('immediate: true'));
  assert.ok(pi.includes('pi.registerCommand("backlog"'));
});
