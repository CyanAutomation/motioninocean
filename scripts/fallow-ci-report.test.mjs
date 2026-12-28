import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { artifactReport, classifyAudit, summarize } from './fallow-ci-report.mjs';

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const v3Fixture = JSON.parse(readFileSync(new URL('./fixtures/fallow-v3-3.59.1.json', import.meta.url), 'utf8'));
const v4Fixture = JSON.parse(readFileSync(new URL('./fixtures/fallow-v4-4.0.1.json', import.meta.url), 'utf8'));
const sample = verdict => ({
  ...structuredClone(v3Fixture),
  verdict,
  base_ref: base,
  head_sha: head.slice(0, 7),
  attribution: {
    ...v3Fixture.attribution,
    gate: 'new-only',
    dead_code_introduced: 0, dead_code_inherited: 12,
    complexity_introduced: 0, complexity_inherited: 3,
    duplication_introduced: 0, duplication_inherited: 5,
    complexity_worsened: 1, diff_risk_introduced: 0,
  },
  gate_outcomes: { 'audit-verdict': { status: verdict, enforced: true } },
});

const sampleV4 = verdict => ({
  ...structuredClone(v4Fixture),
  verdict,
  exit_code: verdict === 'fail' ? 1 : 0,
  base_ref: base,
  head_sha: head.slice(0, 7),
  attribution: {
    ...v4Fixture.attribution,
    gate: 'new-only',
    dead_code_introduced: 0, dead_code_inherited: 12,
    complexity_introduced: 0, complexity_inherited: 3,
    duplication_introduced: 0, duplication_inherited: 5,
    complexity_worsened: 1, diff_risk_introduced: 0,
  },
  gate_outcomes: { 'audit-verdict': { status: verdict, enforced: true } },
});

test('captured Fallow v3 and v4 reports preserve their actual wire schemas', () => {
  const v3 = classifyAudit(sample('pass'), 0, base, head, '3.59.1', 'enabled');
  const v4 = classifyAudit(sampleV4('pass'), 0, base, head, '4.0.1', 'enabled');
  assert.equal(v3.label, 'Clean');
  assert.equal(v3.report.version, '3.59.1');
  assert.equal(v3.report.schema_version, 15);
  assert.equal(v4.label, 'Clean');
  assert.equal(v4.report.version, '4.0.1');
  assert.equal(v4.report.protocol_version, 1);
  assert.equal(v4.report.schema_version, 1);
});

test('v4 config preserves repository entries, thresholds, severities and v3 duplicate file scope', () => {
  const config = JSON.parse(readFileSync(new URL('../.fallowrc.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.entry, [
    'frontend/src/app.ts', 'frontend/src/settings.ts', 'frontend/src/management.ts',
    'frontend/src/api-docs.ts', 'pi_camera_in_docker/static/js/*.js',
    'pi_camera_in_docker/static/css/*.css', 'scripts/*.js', 'tests/frontend/*.mjs',
  ]);
  assert.deepEqual(config.health, {
    maxCyclomatic: 20, maxCognitive: 15, maxCrap: 500, maxUnitSize: 120,
    ignore: ['**/node_modules/**', 'pi_camera_in_docker/static/js/*.js'],
  });
  assert.equal(config.duplication.mode, 'exact');
  assert.equal(config.duplication.minTokens, 50);
  assert.equal(config.duplication.minLines, 5);
  assert.equal(config.duplication.threshold, undefined);
  assert.equal(config.duplication.tests.ignore, false);
  assert.deepEqual(config.duplication.ignore, [
    'pi_camera_in_docker/static/js/*.js', '**/*.test.*', '**/*.spec.*', '**/__tests__/**', '**/__mocks__/**',
  ]);
  for (const rule of [
    'unused-file', 'high-cyclomatic-complexity', 'high-cognitive-complexity', 'high-crap-score',
    'duplicate-export', 'unused-class-member', 'unused-enum-member',
  ]) assert.equal(config.rules[rule], 'error', rule);
});

test('Fallow v4 requires the exact protocol, schema, version, sections and exit code', () => {
  for (const [verdict, status, label] of [
    ['pass', 0, 'Clean'], ['warn', 0, 'Warnings'], ['fail', 1, 'Introduced findings'],
  ]) {
    const result = classifyAudit(sampleV4(verdict), status, base, head, '4.0.1', 'enabled');
    assert.equal(result.label, label);
    assert.equal(result.exit, 0);
  }

  for (const report of [
    { ...sampleV4('pass'), version: '4.0.2' },
    { ...sampleV4('pass'), schema_version: 15 },
    { ...sampleV4('pass'), protocol_version: 2 },
    { ...sampleV4('pass'), exit_code: 1 },
    { ...sampleV4('pass'), summary: { ...sampleV4('pass').summary, total_findings: 1 } },
    { ...sampleV4('pass'), summary: { ...sampleV4('pass').summary, dead_code_skipped: true } },
    { ...sampleV4('pass'), dead_code: undefined },
    { ...sampleV4('pass'), health: undefined },
    { ...sampleV4('pass'), duplication: undefined },
    { ...sampleV4('pass'), architecture: undefined },
    { ...sampleV4('pass'), summary: { total_findings: 0 } },
    { ...sampleV4('pass'), workspace_diagnostics: undefined },
    { ...sampleV4('pass'), skipped: ['health'] },
    { ...sampleV4('pass'), base_snapshot_skipped: true },
    { ...sampleV4('pass'), health: { ...sampleV4('pass').health, sections: ['css'] } },
    { ...sampleV4('pass'), health: { ...sampleV4('pass').health, summary: { total_findings: 1 } } },
  ]) {
    const result = classifyAudit(report, 0, base, head, '4.0.1', 'enabled');
    assert.equal(result.exit, 2);
    assert.equal(result.label, 'Audit execution error');
  }
});

test('Fallow v4 analysis diagnostics reject malformed and degraded reports', () => {
  const report = sampleV4('pass');
  report.workspace_diagnostics = [{
    kind: 'boundaries-not-configured', path: 'src/index.js', message: 'Informational',
  }];
  const result = classifyAudit(report, 0, base, head, '4.0.1', 'enabled');
  assert.equal(result.exit, 0);
  assert.match(summarize(result), /Architecture \| Not measured \| Not measured/);
  assert.match(summarize(result), /Boundary checks did not run because no boundaries are configured/);
  report.workspace_diagnostics.push({
    kind: 'rule-packs-not-configured', path: '.', message: 'Informational',
  });
  assert.match(summarize(classifyAudit(report, 0, base, head, '4.0.1', 'enabled')),
    /Policy checks did not run because no rule packs are configured/);
  report.workspace_diagnostics.push({
    kind: 'source-parse-degraded', path: 'src/index.js', message: 'Could not analyze', degrades_analysis: true,
  });
  assert.equal(classifyAudit(report, 0, base, head, '4.0.1', 'enabled').exit, 2);
  report.workspace_diagnostics = [{ kind: 'invalid-diagnostic' }];
  assert.equal(classifyAudit(report, 0, base, head, '4.0.1', 'enabled').exit, 2);
});

test('v4 CSS evidence follows the declared styling profile while core health stays required', () => {
  const report = sampleV4('pass');
  report.health.sections = ['complexity', 'vital-signs'];
  assert.equal(classifyAudit(report, 0, base, head, '4.0.1', 'enabled').exit, 2);
  assert.equal(classifyAudit(report, 0, base, head, '4.0.1', 'disabled').label, 'Clean');
  report.health.sections = ['css'];
  assert.equal(classifyAudit(report, 0, base, head, '4.0.1', 'disabled').exit, 2);
});

test('clean, warnings and introduced findings are distinct advisory outcomes', () => {
  for (const [verdict, status, label] of [['pass', 0, 'Clean'], ['warn', 0, 'Warnings'], ['fail', 1, 'Introduced findings']]) {
    const result = classifyAudit(sample(verdict), status, base, head);
    assert.equal(result.label, label);
    assert.equal(result.exit, 0);
    assert.match(summarize(result), /Dead code \| 0 \| 12/);
  }
});

test('runner errors, malformed/missing reports and mismatched verdicts fail visibly', () => {
  for (const [report, status, actualBase, actualHead] of [
    [sample('pass'), 2, base, head],
    [sample('pass'), 127, base, head],
    [undefined, 0, base, head],
    [{ verdict: 'pass' }, 0, base, head],
    [{ ...sample('pass'), schema_version: 16 }, 0, base, head],
    [sample('pass'), 1, base, head],
    [sample('fail'), 0, base, head],
    [sample('pass'), 0, 'c'.repeat(40), head],
    [sample('pass'), 0, base, 'c'.repeat(40)],
    [{ ...sample('pass'), attribution: { gate: 'all' } }, 0, base, head],
    [{ ...sample('pass'), attribution: { gate: 'new-only' } }, 0, base, head],
    [{ ...sample('pass'), attribution: undefined }, 0, base, head],
    [{ ...sample('pass'), attribution: null }, 0, base, head],
    [{ ...sample('pass'), attribution: [] }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: [] }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: null }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: null } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: {} } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: { status: 'mystery', enforced: true } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, extra: { status: 'pass', enforced: 'false' } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, parse: { status: 'fail', enforced: true } } }, 0, base, head],
    [{ ...sample('pass'), gate_outcomes: { 'audit-verdict': { status: 'pass', enforced: true }, parse: { status: 'skipped', enforced: true } } }, 0, base, head],
  ]) {
    const result = classifyAudit(report, status, actualBase, actualHead);
    assert.equal(result.exit, 2);
    assert.equal(result.label, 'Audit execution error');
  }
});

test('styling attribution is measured explicitly, including zero counts', () => {
  const report = sample('pass');
  assert.match(summarize(classifyAudit(report, 0, base, head)), /Styling \| 0 \| 0/);
  report.attribution.styling_introduced = 2;
  assert.match(summarize(classifyAudit(report, 0, base, head)), /Styling \| 2 \| 0/);
});

test('known optional gate statuses permit explicitly unenforced or skipped outcomes', () => {
  const report = sample('pass');
  report.gate_outcomes.extra = { status: 'fail', enforced: false };
  report.gate_outcomes.skipped = { status: 'skipped', enforced: false };
  assert.equal(classifyAudit(report, 0, base, head).label, 'Clean');
});

test('degrading analysis diagnostics fail closed without blocking informational diagnostics', () => {
  const report = sample('pass');
  const informational = v3Fixture.dead_code.workspace_diagnostics.find(item => item.kind === 'boundaries-not-configured');
  report.dead_code.workspace_diagnostics = [structuredClone(informational)];
  assert.equal(classifyAudit(report, 0, base, head).exit, 0);
  report.dead_code.workspace_diagnostics.push({
    path: 'src/index.js', kind: 'source-parse-degraded', message: 'Could not analyze', degrades_analysis: true,
  });
  assert.equal(classifyAudit(report, 0, base, head).exit, 2);
  report.dead_code.workspace_diagnostics = [{ kind: 'malformed' }];
  assert.equal(classifyAudit(report, 0, base, head).exit, 2);
});

test('CLI keeps verdict on summary write failure and isolates raw JSON from workflow commands', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-report-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  try {
    // Real checkout, so the abbreviated SHA must uniquely resolve.
    const currentHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const path = join(dir, 'audit.json');
    const report = { ...sample('pass'), base_ref: currentHead, head_sha: currentHead.slice(0, 7),
      details: '##[error]untrusted diagnostic\n::error::untrusted diagnostic' };
    writeFileSync(path, JSON.stringify(report));
    // A directory cannot be appended to as a file, reliably including as root.
    const run = spawnSync(process.execPath, [script, path, '0', currentHead, currentHead], {
      encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /## Fallow: Clean/);
    assert.match(run.stdout, /::warning::Could not write Fallow job summary/);
    const stop = run.stdout.match(/::stop-commands::([0-9a-f-]+)\n/);
    assert.ok(stop);
    const jsonStart = stop.index + stop[0].length;
    const resume = run.stdout.indexOf('\n::' + stop[1] + '::', jsonStart);
    assert.ok(resume > jsonStart);
    assert.match(run.stdout.slice(jsonStart, resume), /untrusted diagnostic/);

    const error = spawnSync(process.execPath, [script, path, '2', currentHead, currentHead], {
      encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir },
    });
    assert.equal(error.status, 2, error.stderr);
    assert.match(error.stdout, /## Fallow: Audit execution error/);
    assert.match(error.stdout, /::error::Fallow exited with status 2/);

    // A matching prefix for a fictitious commit must not be considered valid.
    report.base_ref = base;
    report.head_sha = head.slice(0, 7);
    writeFileSync(path, JSON.stringify(report));
    const unresolved = spawnSync(process.execPath, [script, path, '0', base, head], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: dir } });
    assert.equal(unresolved.status, 2);
    assert.match(unresolved.stdout, /does not uniquely resolve/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('CLI logs captured tool diagnostics with workflow commands disabled', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-diag-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  const currentHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const input = join(dir, 'audit.json');
  const output = join(dir, 'artifact.json');
  const diagnostics = join(dir, 'stderr.txt');
  const env = { ...process.env, GITHUB_STEP_SUMMARY: join(dir, 'test-summary.md') };
  try {
    writeFileSync(input, JSON.stringify({ ...sample('pass'), base_ref: currentHead, head_sha: currentHead.slice(0, 7) }));
    writeFileSync(diagnostics, 'some message\n::error::untrusted diagnostic\n');
    const run = spawnSync(process.execPath, [script, input, '0', currentHead, currentHead, output, diagnostics], { encoding: 'utf8', env });
    assert.equal(run.status, 0);
    const stop = run.stdout.match(/::stop-commands::([0-9a-f-]+)\n/);
    assert.ok(stop);
    const diagStart = stop.index + stop[0].length;
    const resume = run.stdout.indexOf('\n::' + stop[1] + '::', diagStart);
    assert.ok(resume > diagStart);
    assert.match(run.stdout.slice(diagStart, resume), /::error::untrusted diagnostic/);
    assert.doesNotMatch(run.stdout.slice(0, stop.index), /::error::untrusted diagnostic/);
    assert.doesNotMatch(run.stdout.slice(resume), /::error::untrusted diagnostic/);
    const missing = spawnSync(process.execPath, [script, input, '0', currentHead, currentHead, join(dir, 'missing-output.json'), join(dir, 'missing-stderr')], { encoding: 'utf8', env });
    assert.equal(missing.status, 2);
    assert.equal(existsSync(join(dir, 'missing-output.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('structured artifact and examples are bounded, attributed, and command-safe', () => {
  const report = sample('warn');
  report.version = '3.59.1';
  report.complexity = {
    ...report.complexity,
    findings: [
      { introduced: false, attribution: 'inherited', path: 'src/inherited.js', name: 'inherited' },
      { introduced: false, attribution: 'worsened', path: 'src/a.js', line: 4, name: 'f\n::error::bad`', raw: 'SECRET_FRAGMENT' },
      ...Array.from({ length: 210 }, (_, i) => ({ introduced: true, path: 'src/b.js', line: i + 1, name: 'newFn' + i })),
    ],
  };
  report.duplication = {
    ...report.duplication,
    clone_groups: [{ introduced: true, instances: [{ file: 'src/c.js', start_line: 3, fragment: 'SECRET_FRAGMENT' }] }],
  };
  report.dead_code = {
    ...report.dead_code,
    total_issues: 1,
    summary: { ...report.dead_code.summary, total_issues: 1 },
    unused_files: [{ introduced: true, path: 'src/unused.js', actions: ['SECRET_FRAGMENT'] }],
  };
  const result = classifyAudit(report, 0, base, head);
  const artifact = artifactReport(result, base, head);
  assert.equal(artifact.head_sha, head);
  assert.equal(artifact.fallow_version, '3.59.1');
  assert.equal(artifact.verdict, 'warn');
  assert.equal(artifact.findings.length, 200);
  assert.equal(artifact.findings_truncated, true);
  assert.equal(artifact.findings[0].attribution, 'worsened');
  assert.equal(artifact.findings[0].path, 'src/a.js');
  assert.doesNotMatch(JSON.stringify(artifact), /SECRET_FRAGMENT|::error::|src\/inherited/);
  const summary = summarize(result);
  assert.equal(summary.match(/^- (?:Worsened|Introduced) complexity/gm).length, 10);
  assert.doesNotMatch(summary, /SECRET_FRAGMENT|::error::|src\/inherited/);
});

test('package, lockfile and signed local CLI all resolve to exact Fallow 4.0.1', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const packageVersion = JSON.parse(readFileSync(new URL('../node_modules/fallow/package.json', import.meta.url), 'utf8')).version;
  const lockedVersion = lock.packages?.['node_modules/fallow']?.version;
  const fallow = fileURLToPath(new URL('../node_modules/fallow/bin/fallow', import.meta.url));
  const cli = spawnSync(process.execPath, [fallow, '--version'], { encoding: 'utf8' });
  assert.equal(manifest.devDependencies.fallow, '4.0.1');
  assert.equal(lockedVersion, '4.0.1');
  assert.equal(packageVersion, '4.0.1');
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout.split(/\r?\n/, 1)[0], 'fallow 4.0.1');
});

test('real locked Fallow audits verify clean, warnings, findings and execution errors in a disposable Git fixture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fallow-ci-real-'));
  const script = fileURLToPath(new URL('./fallow-ci-report.mjs', import.meta.url));
  const fallow = fileURLToPath(new URL('../node_modules/fallow/bin/fallow', import.meta.url));
  const expectedVersion = JSON.parse(readFileSync(new URL('../node_modules/fallow/package.json', import.meta.url), 'utf8')).version;
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const path = name => join(dir, name);
  const env = { ...process.env, GITHUB_STEP_SUMMARY: path('summary.md') };
  const existing = [
    'function choose(x) {',
    ...Array.from({ length: 4 }, (_, i) => '  if (x === ' + i + ') return ' + i + ';'),
    '  return -1;',
    '}',
    'console.log(choose(Number(process.argv[2])));',
    '',
  ].join('\n');
  const commit = (name, source) => {
    writeFileSync(path('src/index.js'), source);
    git('add', 'src');
    git('commit', '-m', name);
    return git('rev-parse', 'HEAD');
  };
  const audit = ref => spawnSync(process.execPath,
    [fallow, 'audit', '--base', ref, '--gate', 'new-only', '--format', 'json'], { cwd: dir, encoding: 'utf8', env });
  const runReporter = (input, status, baseRef, headRef, artifact) =>
    spawnSync(process.execPath,
      [script, input, String(status), baseRef, headRef, artifact, '', expectedVersion, 'enabled'],
      { cwd: dir, encoding: 'utf8', env });
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.test');
    git('config', 'user.name', 'Fallow fixture');
    mkdirSync(path('src'));
    mkdirSync(path('node_modules')); // no fixture dependencies
    writeFileSync(path('package.json'), JSON.stringify({ name: 'audit-fixture', private: true, type: 'module', main: 'src/index.js' }));
    writeFileSync(path('.fallowrc.json'), JSON.stringify({ entry: ['src/index.js'], health: { maxCognitive: 3, maxCyclomatic: 3 } }));
    git('add', 'package.json', '.fallowrc.json');
    const baseRef = commit('base', existing);

    const cases = [
      { label: 'clean', expected: 'pass', status: 0, source: existing.replace('console.log', 'console.info') },
      { label: 'warn', expected: 'warn', status: 0, source: existing.replace('  return -1;', '  if (x === 4) return 4;\n  return -1;') },
      { label: 'fail', expected: 'fail', status: 1, source: existing, orphan: true },
    ];
    for (const fixture of cases) {
      git('checkout', '--detach', baseRef);
      if (fixture.orphan) writeFileSync(path('src/unused.js'), 'export const unused = 1;\n');
      const headRef = commit(fixture.label, fixture.source);
      const run = audit(baseRef);
      assert.equal(run.status, fixture.status, run.stderr);
      const report = JSON.parse(run.stdout);
      assert.equal(report.verdict, fixture.expected);
      assert.equal(report.version, expectedVersion);
      const input = path(fixture.label + '.json');
      const output = path(fixture.label + '-artifact.json');
      writeFileSync(input, run.stdout);
      const classified = runReporter(input, run.status, baseRef, headRef, output);
      assert.equal(classified.status, 0, classified.stderr);
      const retained = JSON.parse(readFileSync(output, 'utf8'));
      assert.equal(retained.verdict, fixture.expected);
      assert.equal(retained.base_ref, baseRef);
      assert.equal(retained.head_sha, headRef);
      if (fixture.expected === 'warn') assert.ok(retained.findings.some(finding => finding.attribution === 'worsened' && finding.name === 'choose'));
      if (fixture.expected === 'fail') assert.ok(retained.findings.some(finding => finding.kind === 'dead_code' && finding.path === 'src/unused.js'));
      // Retention errors fail even when the underlying audit is valid.
      assert.equal(runReporter(input, run.status, baseRef, headRef, output).status, 2);
    }
    const invalid = audit('not-a-valid-ref');
    assert.equal(invalid.status, 2);
    const malformed = path('malformed.json');
    const invalidArtifact = path('invalid-artifact.json');
    writeFileSync(malformed, '{broken');
    assert.equal(runReporter(malformed, 0, baseRef, git('rev-parse', 'HEAD'), invalidArtifact).status, 2);
    assert.equal(runReporter(malformed, invalid.status, baseRef, git('rev-parse', 'HEAD'), invalidArtifact).status, 2);
    assert.equal(existsSync(invalidArtifact), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
