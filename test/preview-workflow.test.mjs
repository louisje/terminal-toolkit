import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';

const read = name => parse(readFileSync(new URL('../.github/workflows/' + name, import.meta.url), 'utf8'));
test('preview is manual, draft is opt-in and never publishes npm latest', () => {
  const w = read('preview.yml');
  assert.deepEqual(Object.keys(w.on), ['workflow_dispatch']);
  assert.equal(w.on.workflow_dispatch.inputs.create_draft.default, false);
  assert.equal(w.permissions.contents, 'read');
  assert.equal(w.jobs.draft.permissions.contents, 'write');
  assert.equal(w.jobs.draft.environment, 'preview-release');
  const commands = w.jobs.draft.steps.map(s => s.run || '').join('\n');
  assert.match(commands, /--verify-tag --draft --prerelease/);
  assert.match(commands, /preview-provenance.py verify/);
  assert.match(commands, /WORKFLOW_SHA/);
  assert.match(commands, /gh api.*git\/ref\/tags\//);
  for (const job of Object.values(w.jobs)) {
    for (const step of job.steps) if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/);
  }
  assert.doesNotMatch(commands, /preview\/["']?\*/);
  assert.doesNotMatch(JSON.stringify(w), /npm publish/);
});
test('stable publishing excludes preview and checks source version', () => {
  const w = read('publish.yml');
  assert.match(w.jobs.publish.if, /!contains\(github.ref_name, '-'/);
  const commands = w.jobs.publish.steps.map(s => s.run || '').join('\n');
  assert.match(commands, /RELEASE_TAG/);
  assert.match(commands, /package.json/);
});
