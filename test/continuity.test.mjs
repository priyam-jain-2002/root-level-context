import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/root-level-context/scripts/continue-on-switch.py', import.meta.url));
const python = process.env.ROOT_LEVEL_CONTEXT_TEST_PYTHON || 'python3';
const pythonAvailable = spawnSync(python, ['--version']).status === 0;
const voyagerAvailable = spawnSync(python, ['-c', 'import voyager']).status === 0;
const codexSession = '62c32888-e0a1-4c3c-ac1e-f229fb6c62cf';
const claudeSession = 'a4eea333-fba4-46a1-b041-f0ebf7d015fd';

function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'continuity-test-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const unrelated = join(base, 'unrelated');
  for (const directory of [project, unrelated]) {
    execFileSync('git', ['init', '-q', directory]);
  }

  const event = (provider, prompt, options = {}) => {
    const sid = provider === 'codex' ? codexSession : claudeSession;
    const input = JSON.stringify({
      hook_event_name: 'UserPromptSubmit',
      cwd: options.cwd ?? project,
      prompt,
      session_id: sid,
      transcript_path: options.transcript ?? null,
    });
    const output = execFileSync(python, [script, provider, options.repo ?? project], {
      encoding: 'utf8', input, env: { ...process.env, ROOT_LEVEL_CONTEXT_CONTINUITY_DIR: join(base, 'state') },
    });
    return output ? JSON.parse(output).hookSpecificOutput.additionalContext : '';
  };
  return { base, project, unrelated, event };
}

test('bare continue recovers a rejected prompt and stays in the selected checkout', { skip: !pythonAvailable }, (t) => {
  const { event, unrelated } = setup(t);
  assert.equal(event('codex', 'Release marker sage-429.'), '');
  assert.equal(event('claude', 'continue', { cwd: unrelated, repo: unrelated }), '');
  assert.equal(event('claude', 'continue', { cwd: unrelated }), '');
  assert.match(event('claude', 'Continue.'), /sage-429/);
  assert.equal(event('claude', 'continue'), '');
  assert.equal(event('claude', 'Separate request about release marker fern-372.'), '');
  assert.match(event('codex', 'continue with this'), /fern-372/);
});

test('adapter handoff includes recent answers and omits tool output', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const lines = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Check the release.' }] } },
    { type: 'response_item', payload: { type: 'function_call_output', output: 'secret-synthetic-tool-output' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The release passed with marker violet-716. ' + '界'.repeat(1900) }] } },
  ];
  writeFileSync(transcript, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  assert.equal(event('codex', 'Check the release.', { transcript }), '');
  const context = event('claude', 'continue');
  assert.match(context, /violet-716/);
  assert.doesNotMatch(context, /secret-synthetic-tool-output/);
  assert.ok(Buffer.byteLength(context) <= 4096);
});
