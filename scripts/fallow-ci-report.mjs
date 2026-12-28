import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const count = value => Number.isSafeInteger(value) && value >= 0;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const objectList = value => Array.isArray(value) && value.every(record);
const sha = /^[0-9a-f]{40}$/;
const supportedVersions = new Set(['3.59.1', '4.0.1']);
const commonAttributionCounts = [
  'dead_code_introduced', 'dead_code_inherited',
  'complexity_introduced', 'complexity_inherited', 'complexity_worsened',
  'duplication_introduced', 'duplication_inherited', 'duplication_demoted',
  'styling_introduced', 'styling_inherited', 'diff_risk_introduced',
];
const v4AttributionCounts = [
  ...commonAttributionCounts,
  'invalid_suppression_marker_introduced', 'invalid_suppression_marker_inherited',
  'invalid_threshold_override_introduced', 'invalid_threshold_override_inherited',
];
const artifactAttributionCounts = [
  ...v4AttributionCounts,
];

function matchesHead(value, head) {
  return typeof value === 'string' && /^[0-9a-f]{7,40}$/.test(value) && head.startsWith(value);
}

function hasExpectedSchema(report, version) {
  if (version === '3.59.1') {
    return report.version === version && report.protocol_version === undefined && report.schema_version === 15;
  }
  return version === '4.0.1'
    && report.version === version && report.protocol_version === 1 && report.schema_version === 1;
}

function hasV3DeadCode(section) {
  return record(section)
    && section.schema_version === 13
    && count(section.total_issues)
    && record(section.summary)
    && section.summary.total_issues === section.total_issues
    && Array.isArray(section.workspace_diagnostics);
}

function hasV3Complexity(section, stylingMode) {
  const sections = record(section) ? section.sections : undefined;
  return record(section)
    && section.schema_version === 14
    && objectList(section.findings)
    && record(section.summary)
    && record(section.vital_signs)
    && Array.isArray(sections)
    && sections.includes('complexity')
    && sections.includes('vital-signs')
    && (stylingMode === 'disabled' || sections.includes('css'));
}

function hasV3Duplication(section) {
  return record(section)
    && section.schema_version === 10
    && objectList(section.clone_groups)
    && record(section.stats);
}

function hasV3Sections(report, stylingMode) {
  return [
    hasV3DeadCode(report.dead_code),
    hasV3Complexity(report.complexity, stylingMode),
    hasV3Duplication(report.duplication),
  ].every(Boolean);
}

function hasSectionCount(section) {
  return record(section)
    && section.schema_version === 1
    && record(section.summary)
    && objectList(section.findings)
    && count(section.summary.total_findings)
    && section.summary.total_findings === section.findings.length
    && (section.total_findings === undefined || section.total_findings === section.summary.total_findings);
}

function hasV4Health(section, stylingMode) {
  const sections = record(section) ? section.sections : undefined;
  return hasSectionCount(section)
    && Array.isArray(sections)
    && sections.includes('complexity')
    && sections.includes('vital-signs')
    && (stylingMode === 'disabled' || sections.includes('css'));
}

function hasV4Summary(summary) {
  return record(summary)
    && count(summary.total_findings)
    && record(summary.by_rule)
    && ['dead_code_skipped', 'complexity_skipped', 'duplication_skipped', 'architecture_skipped']
      .every(key => summary[key] === undefined || summary[key] === false);
}

function hasNoSkippedV4Sections(skipped) {
  return skipped === undefined || (Array.isArray(skipped) && skipped.length === 0);
}

function hasV4Sections(report, stylingMode) {
  const validSections = [
    hasSectionCount(report.dead_code), hasV4Health(report.health, stylingMode),
    hasSectionCount(report.duplication), hasSectionCount(report.architecture),
  ].every(Boolean);
  if (!validSections || !hasV4Summary(report.summary)) return false;
  const sectionFindings = report.dead_code.summary.total_findings
    + report.health.summary.total_findings
    + report.duplication.summary.total_findings
    + report.architecture.summary.total_findings;
  return [
    report.summary.total_findings === sectionFindings,
    hasNoSkippedV4Sections(report.skipped),
    report.base_snapshot_skipped === undefined || report.base_snapshot_skipped === false,
    Array.isArray(report.workspace_diagnostics),
  ].every(Boolean);
}

function hasValidAttribution(attribution, version) {
  const required = version === '4.0.1' ? v4AttributionCounts : commonAttributionCounts;
  return record(attribution)
    && attribution.gate === 'new-only'
    && attribution.worsened === 'warn'
    && required.every(key => count(attribution[key]));
}

function isAudit(report, base, head, version, stylingMode) {
  if (!record(report) || !supportedVersions.has(version)) return false;
  return [
    report.kind === 'audit',
    report.command === 'audit',
    hasExpectedSchema(report, version),
    version === '3.59.1' ? hasV3Sections(report, stylingMode) : hasV4Sections(report, stylingMode),
    ['pass', 'warn', 'fail'].includes(report.verdict),
    count(report.changed_files_count) && report.changed_files_count > 0,
    report.base_ref === base,
    matchesHead(report.head_sha, head),
  ].every(Boolean);
}

function isGateOutcome(outcome) {
  return record(outcome)
    && ['pass', 'warn', 'fail', 'skipped'].includes(outcome.status)
    && typeof outcome.enforced === 'boolean';
}

function hasConsistentGates(report, status, version) {
  const gates = report.gate_outcomes;
  if (!record(gates) || Object.keys(gates).length === 0 || !Object.values(gates).every(isGateOutcome)) return false;
  const verdictGate = gates['audit-verdict'];
  const additionalFailure = Object.entries(gates).some(([key, outcome]) =>
    key !== 'audit-verdict' && ['fail', 'skipped'].includes(outcome.status) && outcome.enforced);
  return [
    status === (report.verdict === 'fail' ? 1 : 0),
    version !== '4.0.1' || report.exit_code === status,
    verdictGate?.status === report.verdict,
    verdictGate?.enforced === true,
    !additionalFailure,
  ].every(Boolean);
}

function isValidDiagnostic(diagnostic) {
  return record(diagnostic)
    && typeof diagnostic.kind === 'string'
    && diagnostic.kind.length > 0
    && typeof diagnostic.path === 'string'
    && typeof diagnostic.message === 'string'
    && (diagnostic.degrades_analysis === undefined || typeof diagnostic.degrades_analysis === 'boolean');
}

function diagnosticsState(report, version) {
  const diagnostics = version === '3.59.1'
    ? report.dead_code.workspace_diagnostics
    : report.workspace_diagnostics;
  if (!Array.isArray(diagnostics) || !diagnostics.every(isValidDiagnostic)) return 'invalid';
  return diagnostics.some(diagnostic => diagnostic.degrades_analysis === true) ? 'degraded' : 'valid';
}

export function classifyAudit(report, status, base, head, expectedVersion = '3.59.1', stylingMode = 'enabled') {
  const error = reason => ({ label: 'Audit execution error', reason, exit: 2 });
  if (status !== 0 && status !== 1) return error('Fallow exited with status ' + (Number.isSafeInteger(status) ? status : 'unknown') + '.');
  if (!sha.test(base) || !sha.test(head)) return error('Invalid comparison SHA.');
  if (!['enabled', 'disabled'].includes(stylingMode)) return error('Invalid Fallow styling profile.');
  if (!isAudit(report, base, head, expectedVersion, stylingMode)) {
    return error('Invalid or incomplete changed-code audit JSON or unexpected Fallow version.');
  }
  if (!hasValidAttribution(report.attribution, expectedVersion)) return error('Missing or invalid finding attribution.');
  const diagnostics = diagnosticsState(report, expectedVersion);
  if (diagnostics === 'invalid') return error('Missing or invalid analysis diagnostics.');
  if (diagnostics === 'degraded') return error('Fallow reported degraded analysis; the audit is unverified.');
  if (!hasConsistentGates(report, status, expectedVersion)) {
    return error('Fallow exit status or analysis gates disagree with the audit verdict.');
  }
  return {
    label: { pass: 'Clean', warn: 'Warnings', fail: 'Introduced findings' }[report.verdict],
    reason: {
      pass: 'No counted findings in the audited scope.',
      warn: 'Advisory warnings require review.',
      fail: 'Introduced findings require review (advisory, not a merge gate).',
    }[report.verdict],
    exit: 0,
    report,
  };
}

const list = value => Array.isArray(value) ? value : [];
const maxExamples = 10;
const maxArtifactFindings = 200;
const stylingRules = new Set([
  'css-token-drift', 'css-duplicate-block', 'css-selector-complexity', 'css-dead-surface', 'css-broken-reference',
]);

// Encode punctuation/control characters rather than letting PR-controlled
// identifiers inject Markdown or workflow commands.
function displayIdentifier(value) {
  if (typeof value !== 'string' || !value) return 'unknown';
  return value.slice(0, 160).replace(/[^A-Za-z0-9_./ -]/gu,
    character => '\\u{' + character.codePointAt(0).toString(16) + '}');
}

function optionalIdentifier(value) {
  return typeof value === 'string' && value ? displayIdentifier(value) : null;
}

function location(file, line) {
  return { path: displayIdentifier(file), line: count(line) ? line : null };
}

function formatLocation({ path, line }) {
  return '`' + path + (line === null ? '' : ':' + line) + '`';
}

function* v3ComplexityIdentities(report) {
  for (const finding of list(report.complexity?.findings)) {
    if (finding?.introduced === true || finding?.attribution === 'worsened') {
      yield {
        kind: 'complexity',
        attribution: finding.attribution === 'worsened' ? 'worsened' : 'introduced',
        name: displayIdentifier(finding.name),
        rule: displayIdentifier(finding.rule),
        ...location(finding.path, finding.line),
      };
    }
  }
}

function* v3DuplicationIdentities(report) {
  for (const group of list(report.duplication?.clone_groups)) {
    if (group?.introduced !== true) continue;
    const locations = list(group.instances)
      .filter(instance => typeof instance?.file === 'string')
      .slice(0, 2);
    if (locations.length) {
      yield {
        kind: 'duplication', attribution: 'introduced',
        locations: locations.map(instance => location(instance.file, instance.start_line)),
      };
    }
  }
}

function* v3DeadCodeIdentities(report) {
  const deadCode = record(report.dead_code) ? report.dead_code : {};
  for (const [rule, issues] of Object.entries(deadCode)) {
    for (const issue of list(issues)) {
      const file = issue?.path ?? issue?.file;
      if (issue?.introduced !== true || typeof file !== 'string') continue;
      yield {
        kind: 'dead_code', attribution: 'introduced', rule: displayIdentifier(rule),
        ...location(file, issue.line),
      };
    }
  }
}

function v4FindingDetails(finding) {
  return record(finding?.details) ? finding.details : {};
}

function v4FindingAttribution(finding, details) {
  if (details.attribution === 'worsened' || finding.attribution === 'worsened') return 'worsened';
  if (details.introduced === true || finding.introduced === true) return 'introduced';
  return null;
}

function v4FindingLocation(finding, details) {
  const locationInfo = record(finding.location) ? finding.location : {};
  const file = locationInfo.path ?? details.path;
  if (typeof file !== 'string') return null;
  return location(file, locationInfo.line ?? details.line);
}

function v4FindingSeverity(finding, details) {
  return optionalIdentifier(finding.severity ?? details.effective_severity ?? details.severity);
}

function v4HealthIdentity(finding) {
  if (!record(finding) || typeof finding.rule !== 'string') return null;
  const details = v4FindingDetails(finding);
  const attribution = v4FindingAttribution(finding, details);
  if (attribution === null) return null;
  const findingLocation = v4FindingLocation(finding, details);
  if (findingLocation === null) return null;
  return {
    kind: stylingRules.has(finding.rule) ? 'styling' : 'complexity',
    attribution,
    rule: displayIdentifier(finding.rule),
    name: displayIdentifier(details.name ?? finding.rule),
    severity: v4FindingSeverity(finding, details),
    ...findingLocation,
  };
}

function* v4HealthIdentities(report) {
  for (const finding of list(report.health?.findings)) {
    const identity = v4HealthIdentity(finding);
    if (identity) yield identity;
  }
}

function* v4DuplicationIdentities(report) {
  for (const finding of list(report.duplication?.findings)) {
    if (!record(finding) || finding.rule !== 'code-duplication') continue;
    const details = record(finding.details) ? finding.details : {};
    if (details.introduced !== true && finding.introduced !== true) continue;
    const locations = list(details.instances ?? finding.instances)
      .filter(instance => record(instance) && typeof instance.file === 'string')
      .slice(0, 2);
    if (locations.length) {
      yield {
        kind: 'duplication', attribution: 'introduced',
        severity: optionalIdentifier(finding.severity ?? details.effective_severity ?? details.severity),
        locations: locations.map(instance => location(instance.file, instance.start_line)),
      };
    }
  }
}

function v4CodeIdentity(finding, kind) {
  if (!record(finding) || typeof finding.rule !== 'string') return null;
  const details = v4FindingDetails(finding);
  if (details.introduced !== true && finding.introduced !== true) return null;
  const findingLocation = v4FindingLocation(finding, details);
  if (findingLocation === null) return null;
  return {
    kind,
    attribution: 'introduced',
    rule: displayIdentifier(finding.rule),
    severity: v4FindingSeverity(finding, details),
    ...findingLocation,
  };
}

function* v4CodeIdentities(section, kind) {
  for (const finding of list(section?.findings)) {
    const identity = v4CodeIdentity(finding, kind);
    if (identity) yield identity;
  }
}

function* findingIdentities(report) {
  if (report.version === '3.59.1') {
    yield* v3ComplexityIdentities(report);
    yield* v3DuplicationIdentities(report);
    yield* v3DeadCodeIdentities(report);
    return;
  }
  yield* v4HealthIdentities(report);
  yield* v4DuplicationIdentities(report);
  yield* v4CodeIdentities(report.dead_code, 'dead_code');
  yield* v4CodeIdentities(report.architecture, 'architecture');
}

function architectureCounts(report) {
  if (report.workspace_diagnostics.some(diagnostic => diagnostic.kind === 'boundaries-not-configured')) return null;
  const findings = list(report.architecture?.findings).filter(record);
  return {
    introduced: findings.filter(finding => finding.introduced === true
      || (record(finding.details) && finding.details.introduced === true)).length,
    inherited: findings.filter(finding => finding.introduced === false
      || (record(finding.details) && finding.details.introduced === false)).length,
  };
}

// Retain a bounded structured projection rather than copying source fragments,
// arbitrary diagnostics or suggested commands into a downloadable artifact.
export function artifactReport(result, base, head) {
  const { report } = result;
  if (!report) throw new Error('Cannot retain an invalid audit.');
  const findings = [];
  let truncated = false;
  for (const finding of findingIdentities(report)) {
    if (findings.length === maxArtifactFindings) {
      truncated = true;
      break;
    }
    findings.push(finding);
  }
  return {
    kind: 'fallow-ci-audit-summary', schema_version: 2,
    adapter: report.version === '3.59.1' ? 'fallow-3.59.1-schema-15' : 'fallow-4.0.1-protocol-1-schema-1',
    source_protocol_version: count(report.protocol_version) ? report.protocol_version : null,
    source_schema_version: report.schema_version,
    fallow_version: report.version,
    verdict: report.verdict, base_ref: base, head_sha: head,
    changed_files_count: report.changed_files_count,
    attribution: Object.fromEntries(artifactAttributionCounts
      .filter(key => count(report.attribution[key]))
      .map(key => [key, report.attribution[key]])),
    findings, findings_truncated: truncated,
  };
}

function formatFinding(finding) {
  switch (finding.kind) {
    case 'complexity':
      return (finding.attribution === 'worsened' ? 'Worsened' : 'Introduced')
        + ' complexity (`' + finding.rule + '`)' + (finding.severity ? ' [' + finding.severity + ']' : '')
        + ': ' + formatLocation(finding) + ' — `' + finding.name + '`';
    case 'styling':
      return 'Introduced styling (`' + finding.rule + '`)' + (finding.severity ? ' [' + finding.severity + ']' : '')
        + ': ' + formatLocation(finding);
    case 'duplication':
      return 'Introduced duplication' + (finding.severity ? ' [' + finding.severity + ']' : '')
        + ': ' + finding.locations.map(formatLocation).join(' and ');
    case 'dead_code':
      return 'Introduced dead code (`' + finding.rule + '`)' + (finding.severity ? ' [' + finding.severity + ']' : '')
        + ': ' + formatLocation(finding);
    case 'architecture':
      return 'Introduced architecture (`' + finding.rule + '`)' + (finding.severity ? ' [' + finding.severity + ']' : '')
        + ': ' + formatLocation(finding);
    default:
      return 'Introduced finding: ' + formatLocation(finding);
  }
}

function measuredAttribution(attribution, key, suffix) {
  const value = attribution[key + '_' + suffix];
  return count(value) ? value : 'Not reported';
}

function attributionRows(report) {
  const rows = [
    ['dead_code', 'Dead code'], ['complexity', 'Complexity'], ['duplication', 'Duplication'], ['styling', 'Styling'],
  ].map(([key, label]) => '| ' + label + ' | '
    + measuredAttribution(report.attribution, key, 'introduced') + ' | '
    + measuredAttribution(report.attribution, key, 'inherited') + ' |');
  if (report.version === '4.0.1') {
    const counts = architectureCounts(report);
    rows.push(counts
      ? '| Architecture | ' + counts.introduced + ' | ' + counts.inherited + ' |'
      : '| Architecture | Not measured | Not measured |');
  }
  return rows;
}

function diagnosticCoverageNotes(report) {
  const diagnostics = report.version === '3.59.1'
    ? report.dead_code.workspace_diagnostics
    : report.workspace_diagnostics;
  return diagnostics.map(diagnostic => {
    switch (diagnostic.kind) {
      case 'boundaries-not-configured':
        return 'Boundary checks did not run because no boundaries are configured.';
      case 'rule-packs-not-configured':
        return 'Policy checks did not run because no rule packs are configured.';
      case 'duplication-ignore-unmatched':
        return 'Duplication ignore pattern `' + displayIdentifier(diagnostic.pattern) + '` matched no files.';
      case 'health-ignore-unmatched':
        return 'Health ignore pattern `' + displayIdentifier(diagnostic.pattern) + '` matched no files.';
      default:
        return 'Fallow reported non-degrading diagnostic `' + displayIdentifier(diagnostic.kind) + '`.';
    }
  });
}

function summaryExamples(report) {
  const examples = [];
  for (const finding of findingIdentities(report)) {
    if (examples.length >= maxExamples) break;
    examples.push('- ' + formatFinding(finding));
  }
  return examples.length
    ? ['', 'Examples of introduced or worsened findings (up to 10):', '', ...examples]
    : [];
}

function reportSummaryLines(report) {
  const lines = ['', 'Fallow version: ' + report.version, 'Changed files: ' + report.changed_files_count];
  if (count(report.summary?.total_findings)) lines.push('Reported findings: ' + report.summary.total_findings);
  lines.push('', '| Analysis | Introduced | Inherited |', '| --- | ---: | ---: |', ...attributionRows(report));
  if (count(report.attribution.complexity_worsened)) {
    lines.push('', 'Worsened complexity: ' + report.attribution.complexity_worsened);
  }
  if (count(report.attribution.diff_risk_introduced)) {
    lines.push('', 'Introduced diff risks: ' + report.attribution.diff_risk_introduced);
  }
  lines.push(...summaryExamples(report));
  const coverageNotes = diagnosticCoverageNotes(report);
  if (coverageNotes.length) lines.push('', 'Analysis coverage notes:', '', ...coverageNotes.map(note => '- ' + note));
  lines.push('', 'See the audit log for all findings and the seven-day validated artifact for bounded finding identities; inherited debt is advisory.');
  return lines;
}

export function summarize(result) {
  const lines = ['## Fallow: ' + result.label, '', result.reason];
  if (result.report) lines.push(...reportSummaryLines(result.report));
  return lines.join('\n') + '\n';
}

function hasUniqueHead(prefix, expected) {
  try {
    // Fallow may abbreviate the head SHA. Require it to identify exactly the
    // checked-out commit, not merely share a textual prefix with the head.
    const matches = execFileSync('git', ['rev-parse', '--disambiguate=' + prefix],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return matches === expected;
  } catch {
    return false;
  }
}

function logSummary(summary) {
  console.log(summary);
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  } catch {
    console.log('::warning::Could not write Fallow job summary; verdict preserved in the audit log.');
  }
}

function logProtected(value) {
  // Disable workflow commands for PR-controlled paths/messages in raw output.
  const token = randomUUID();
  console.log('::stop-commands::' + token);
  try {
    console.log(value);
  } finally {
    console.log('::' + token + '::');
  }
}

function validatedResult(file, status, base, head, expectedVersion, stylingMode) {
  let report;
  try { report = JSON.parse(readFileSync(file, 'utf8')); } catch { /* classify incomplete output */ }
  const result = classifyAudit(report, /^\d+$/.test(status ?? '') ? Number(status) : 2,
    base, head, expectedVersion, stylingMode);
  if (result.report && !hasUniqueHead(result.report.head_sha, head)) {
    return { label: 'Audit execution error', reason: 'Reported head SHA does not uniquely resolve to the expected commit.', exit: 2 };
  }
  return result;
}

function retainArtifact(result, artifact, base, head) {
  if (!result.report || !artifact) return result;
  try {
    // Only validated, exact-head reports are retained. An existing path is
    // not overwritten, since it might contain stale or untrusted content.
    writeFileSync(artifact, JSON.stringify(artifactReport(result, base, head), null, 2) + '\n', {
      mode: 0o600, flag: 'wx',
    });
    return result;
  } catch {
    return { label: 'Audit execution error', reason: 'Cannot retain validated audit report.', exit: 2 };
  }
}

function logDiagnostics(file) {
  if (!file) return true;
  try {
    const diagnostics = readFileSync(file, 'utf8');
    if (diagnostics) logProtected(diagnostics);
    return true;
  } catch {
    return false;
  }
}

function main() {
  const [file, status, base, head, artifact, diagnostics, expectedVersion = '3.59.1', stylingMode = 'enabled'] = process.argv.slice(2);
  const result = logDiagnostics(diagnostics)
    ? retainArtifact(validatedResult(file, status, base, head, expectedVersion, stylingMode), artifact, base, head)
    : { label: 'Audit execution error', reason: 'Cannot read audit diagnostics.', exit: 2 };
  logSummary(summarize(result));
  if (result.report) logProtected(JSON.stringify(result.report, null, 2));
  if (result.exit) console.log('::error::' + result.reason);
  else if (result.label !== 'Clean') console.log('::warning::Fallow ' + result.label + '. Review the audit report.');
  process.exitCode = result.exit;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
