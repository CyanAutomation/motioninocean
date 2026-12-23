import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const count = value => Number.isSafeInteger(value) && value >= 0;
const sha = /^[0-9a-f]{40}$/;

function matchesHead(value, head) {
  return typeof value === 'string' && /^[0-9a-f]{7,40}$/.test(value) && head.startsWith(value);
}

function isAudit(report, base, head) {
  if (!report) return false;
  return [
    report.kind === 'audit',
    report.command === 'audit',
    count(report.schema_version) && report.schema_version > 0,
    ['pass', 'warn', 'fail'].includes(report.verdict),
    count(report.changed_files_count),
    report.base_ref === base,
    matchesHead(report.head_sha, head),
    report.attribution?.gate === 'new-only',
  ].every(Boolean);
}

function hasValidAttribution(attribution) {
  return ['dead_code', 'complexity', 'duplication'].every(key =>
    ['introduced', 'inherited'].every(suffix => count(attribution[key + '_' + suffix])));
}

function hasConsistentGates(report, status) {
  const gates = report.gate_outcomes ?? {};
  const verdictGate = gates['audit-verdict'];
  const additionalFailure = Object.entries(gates).some(([key, outcome]) =>
    key !== 'audit-verdict' && outcome?.status === 'fail' && outcome.enforced);
  return [
    status === (report.verdict === 'fail' ? 1 : 0),
    verdictGate?.status === report.verdict,
    verdictGate?.enforced === true,
    !additionalFailure,
  ].every(Boolean);
}

export function classifyAudit(report, status, base, head) {
  const error = reason => ({ label: 'Audit execution error', reason, exit: 2 });
  if (status !== 0 && status !== 1) return error('Fallow exited with status ' + (Number.isSafeInteger(status) ? status : 'unknown') + '.');
  if (!sha.test(base) || !sha.test(head)) return error('Invalid comparison SHA.');
  if (!isAudit(report, base, head)) return error('Invalid or incomplete changed-code audit JSON.');
  if (!hasValidAttribution(report.attribution)) return error('Missing or invalid finding attribution.');
  if (!hasConsistentGates(report, status)) return error('Fallow exit status or analysis gates disagree with the audit verdict.');
  return {
    label: { pass: 'Clean', warn: 'Warnings', fail: 'Introduced findings' }[report.verdict],
    reason: { pass: 'No counted findings.', warn: 'Advisory warnings require review.', fail: 'Introduced findings require review (advisory, not a merge gate).' }[report.verdict],
    exit: 0,
    report,
  };
}

export function summarize(result) {
  const lines = ['## Fallow: ' + result.label, '', result.reason];
  if (result.report) {
    const { attribution, changed_files_count } = result.report;
    lines.push('', 'Changed files: ' + changed_files_count, '',
      '| Analysis | Introduced | Inherited |', '| --- | ---: | ---: |');
    for (const [key, label] of [['dead_code', 'Dead code'], ['complexity', 'Complexity'], ['duplication', 'Duplication'], ['styling', 'Styling']]) {
      if (count(attribution[key + '_introduced']) && count(attribution[key + '_inherited'])) {
        lines.push('| ' + label + ' | ' + attribution[key + '_introduced'] + ' | ' + attribution[key + '_inherited'] + ' |');
      }
    }
    if (count(attribution.complexity_worsened)) lines.push('', 'Worsened complexity: ' + attribution.complexity_worsened);
    if (count(attribution.diff_risk_introduced)) lines.push('', 'Introduced diff risks: ' + attribution.diff_risk_introduced);
    lines.push('', 'See the audit log for individual findings; inherited debt is not a merge gate.');
  }
  return lines.join('\n') + '\n';
}

function main() {
  const [file, status, base, head] = process.argv.slice(2);
  let report;
  try { report = JSON.parse(readFileSync(file, 'utf8')); } catch { /* classify incomplete output */ }
  const result = classifyAudit(report, /^\d+$/.test(status ?? '') ? Number(status) : 2, base, head);
  const summary = summarize(result);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(summary);
  if (result.report) console.log(JSON.stringify(result.report, null, 2));
  if (result.exit) console.error('::error::' + result.reason);
  else if (result.label !== 'Clean') console.log('::warning::Fallow ' + result.label + '. Review the audit report.');
  process.exitCode = result.exit;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

