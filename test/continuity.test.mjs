import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/root-level-context/scripts/continue-on-switch.py', import.meta.url));
const installer = fileURLToPath(new URL('../skills/root-level-context/scripts/install-continuity.mjs', import.meta.url));
const python = process.env.ROOT_LEVEL_CONTEXT_TEST_PYTHON || 'python3';
const pythonAvailable = spawnSync(python, ['--version']).status === 0;
const voyagerAvailable = spawnSync(python, ['-c', 'import voyager']).status === 0;
if (process.env.ROOT_LEVEL_CONTEXT_TEST_REQUIRE_VOYAGER === '1') {
  assert.ok(voyagerAvailable, 'CI requires the pinned transcript adapters.');
}
const codexSession = '62c32888-e0a1-4c3c-ac1e-f229fb6c62cf';
const claudeSession = 'a4eea333-fba4-46a1-b041-f0ebf7d015fd';
const secondSession = 'dab3a1d9-2e3e-4120-bf09-ab177da764ae';

function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'continuity-test-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const unrelated = join(base, 'unrelated');
  for (const directory of [project, unrelated]) {
    execFileSync('git', ['init', '-q', directory]);
  }

  const invocation = (provider, prompt, options = {}) => {
    const sid = options.session ?? (provider === 'codex' ? codexSession : claudeSession);
    const input = JSON.stringify({
      hook_event_name: options.hook ?? 'UserPromptSubmit',
      cwd: options.cwd ?? project,
      prompt,
      session_id: sid,
      transcript_path: options.transcript ?? null,
      last_assistant_message: options.final ?? null,
    });
    const args = [script, provider, options.repo ?? project];
    const settings = {
      encoding: 'utf8', input, env: { ...process.env, ROOT_LEVEL_CONTEXT_CONTINUITY_DIR: join(base, 'state'), ...options.env },
    };
    return { args, settings };
  };
  const context = (output) => output ? JSON.parse(output).hookSpecificOutput?.additionalContext ?? '' : '';
  const rawEvent = (...params) => {
    const { args, settings } = invocation(...params);
    const output = execFileSync(python, args, settings);
    return output ? JSON.parse(output) : {};
  };
  const event = (...params) => {
    const { args, settings } = invocation(...params);
    return context(execFileSync(python, args, settings));
  };
  const asyncEvent = (...params) => {
    const { args, settings } = invocation(...params);
    return new Promise((resolve, reject) => {
      const child = spawn(python, args, { env: settings.env, stdio: ['pipe', 'pipe', 'ignore'] });
      let output = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) reject(new Error(`Hook exited with status ${code}.`));
        else {
          try { resolve(context(output)); }
          catch (error) { reject(error); }
        }
      });
      child.stdin.end(settings.input);
    });
  };
  return { base, project, unrelated, event, asyncEvent, rawEvent };
}

test('bare continue recovers a rejected prompt and stays in the selected checkout', { skip: !pythonAvailable }, (t) => {
  const { event, rawEvent, unrelated } = setup(t);
  assert.equal(event('codex', 'Release marker sage-429.'), '');
  const empty = rawEvent('claude', 'continue', { cwd: unrelated, repo: unrelated });
  assert.equal(empty.decision, 'block');
  assert.match(empty.reason, /No handoff from the other client was loaded/);
  assert.doesNotMatch(empty.reason, /sage-429/);
  assert.equal(event('claude', 'continue', { cwd: unrelated }), '');
  const handoff = event('claude', 'Continue.');
  assert.match(handoff, /sage-429/);
  assert.match(handoff, /Tool state is unknown/);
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

test('an answered request is not replayed as pending after a long reply', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const say = (role, text) => ({ type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } });
  const lines = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    { ...say('user', 'Ship marker amber-204.'), metadata: { user_input_order: 1 } },
    ...[1, 2, 3, 4, 5].map((n) => say('assistant', `Progress step ${n}.`)),
    say('assistant', 'Done: amber-204 shipped.'),
  ];
  writeFileSync(transcript, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  event('codex', 'Ship marker amber-204.', { transcript });
  const last = event('claude', 'continue').trimEnd().split('\n').at(-1);
  assert.match(last, /"role": "assistant".*amber-204 shipped/);
});

test('an unreadable working tree is never reported as clean', { skip: !pythonAvailable }, (t) => {
  const { base, project, event } = setup(t);
  writeFileSync(join(project, 'dirty.txt'), 'uncommitted work');
  event('codex', 'Edit dirty.txt marker fir-3.');
  const bin = join(base, 'bin');
  mkdirSync(bin);
  const realGit = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *status*) sleep 3;; esac\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
  const handoff = event('claude', 'continue', { env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.match(handoff, /fir-3/);
  assert.match(handoff, /git status unavailable/);
  assert.doesNotMatch(handoff, /"changes": \[\]/);
});

test('a deleted source folder still hands over the recorded request', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const folder = join(project, 'pkg');
  mkdirSync(folder);
  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const lines = [
    { type: 'session_meta', payload: { id: codexSession, cwd: folder, source: 'cli' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Halfway there.' }] } },
  ];
  writeFileSync(transcript, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  event('codex', 'Migrate pkg marker elm-5.', { transcript });
  rmSync(folder, { recursive: true });
  const handoff = event('claude', 'continue');
  assert.match(handoff, /elm-5/);
  assert.match(handoff, /Tool state is unknown/);
});

test('a failing handoff tells the receiver instead of passing a bare continue', { skip: !pythonAvailable }, (t) => {
  const { base, event, rawEvent } = setup(t);
  event('codex', 'Release marker hazel-6.');
  const bin = join(base, 'bin');
  mkdirSync(bin);
  const realGit = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *symbolic-ref*) sleep 3;; esac\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
  const env = { PATH: `${bin}:${process.env.PATH}` };
  const notice = rawEvent('claude', 'continue', { env });
  assert.equal(notice.decision, 'block');
  assert.match(notice.systemMessage, /No handoff .* \(the handoff hook failed\)/);
  assert.equal(event('claude', 'An unrelated request.', { env, session: secondSession }), '');
});

test('credential values are masked before conversation text crosses providers', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const prompt = 'Rotate creds marker yew-8: key sk-live-SYNTHETIC123, db postgres://u:hunter2@db/x, {"api_key":"synth key with spaces"}, fix the password reset flow.';
  event('codex', prompt);
  const promptOnly = event('claude', 'continue');
  assert.match(promptOnly, /yew-8.*\[redacted\].*postgres:\/\/\[redacted\]@db.*password reset flow/);
  assert.doesNotMatch(promptOnly, /SYNTHETIC123|hunter2|synth key with spaces/);

  const transcript = join(base, `rollout-${secondSession}.jsonl`);
  const lines = [
    { type: 'session_meta', payload: { id: secondSession, cwd: project, source: 'cli' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Set AWS key AKIAIOSFODNN7EXAMPLE and Authorization: Bearer eyJsynthetic1 marker yew-9.' }] } },
  ];
  writeFileSync(transcript, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  event('codex', 'Configure the deploy.', { transcript, session: secondSession });
  const native = event('claude', 'continue task dab3a1d9', { session: claudeSession.replace('a4ee', 'c4ee') });
  assert.match(native, /yew-9/);
  assert.doesNotMatch(native, /AKIAIOSFODNN7EXAMPLE|eyJsynthetic1/);
});

test('a handoff states how old the selected task is', { skip: !pythonAvailable }, (t) => {
  const { base, event } = setup(t);
  event('codex', 'Old experiment marker moss-1.');
  const state = join(base, 'state', readdirSync(join(base, 'state'))[0]);
  const source = join(state, readdirSync(state).find((file) => file.startsWith('codex-')));
  const saved = JSON.parse(readFileSync(source, 'utf8'));
  writeFileSync(source, JSON.stringify({ ...saved, updated: Date.now() / 1000 - 30 * 86_400 - 60 }));
  const handoff = event('claude', 'continue');
  assert.match(handoff, /moss-1/);
  assert.match(handoff, /Last recorded activity on codex: 30 days ago\. .*confirm the task/);
  event('codex', 'Fresh marker reed-2.', { session: secondSession });
  assert.match(event('claude', 'continue task dab3a1d9', { session: claudeSession.replace('a4ee', 'c4ee') }), /Last recorded activity on codex: 0 minutes ago/);
});

test('an unknown task ID reaches the model as a possible saved checkpoint', { skip: !pythonAvailable }, (t) => {
  const { rawEvent } = setup(t);
  const result = rawEvent('claude', 'continue task facade-cafe');
  assert.equal(result.decision, undefined);
  assert.match(result.hookSpecificOutput.additionalContext, /No automatic handoff task matches "facade-cafe".*saved checkpoint/);
});

test('a partial change list says how many paths it leaves out', { skip: !pythonAvailable }, (t) => {
  const { project, event } = setup(t);
  for (let index = 0; index < 11; index += 1) writeFileSync(join(project, `file-${index}.txt`), 'x');
  writeFileSync(join(project, 'password-reset.txt'), 'x');
  event('codex', 'Edit many files marker ivy-4.');
  const handoff = event('claude', 'continue');
  assert.match(handoff, /"omitted": 4/);
  assert.doesNotMatch(handoff, /password-reset/);
});

test('a skipped transcript says why recent turns are missing', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const meta = JSON.stringify({ type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } });
  writeFileSync(transcript, meta + '\n' + 'x'.repeat(21 * 1024 * 1024) + '\n');
  event('codex', 'Large session marker oak-9.', { transcript });
  assert.match(event('claude', 'continue'), /oak-9[\s\S]*because the transcript exceeds 20 MiB|because the transcript exceeds 20 MiB[\s\S]*oak-9/);
  const missing = join(base, `rollout-${secondSession}.jsonl`);
  event('codex', 'Second marker elm-7.', { transcript: missing, session: secondSession });
  const handoff = event('claude', 'continue task dab3a1d9', { session: claudeSession.replace('a4ee', 'c4ee') });
  assert.match(handoff, /elm-7/);
  assert.match(handoff, /because the transcript file is missing/);
});

test('a source that wrote its transcript moments ago is reported as possibly running', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const record = (sid) => {
    const transcript = join(base, `rollout-${sid}.jsonl`);
    const lines = [
      { type: 'session_meta', payload: { id: sid, cwd: project, source: 'cli' } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Working.' }] } },
    ];
    writeFileSync(transcript, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
    return transcript;
  };
  event('codex', 'Live marker fern-1.', { transcript: record(codexSession) });
  assert.match(event('claude', 'continue'), /fern-1[\s\S]*may still be running|may still be running[\s\S]*fern-1/);

  const old = record(secondSession);
  event('codex', 'Idle marker fern-2.', { transcript: old, session: secondSession });
  utimesSync(old, new Date(Date.now() - 600_000), new Date(Date.now() - 600_000));
  const idle = event('claude', 'continue task dab3a1d9', { session: claudeSession.replace('a4ee', 'c4ee') });
  assert.match(idle, /fern-2/);
  assert.doesNotMatch(idle, /may still be running/);
});

test('a slow first Git call is tolerated, and a stalled one is reported', { skip: !pythonAvailable }, (t) => {
  const { base, event, rawEvent } = setup(t);
  event('codex', 'Cold start marker larch-3.');
  const realGit = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git');
  const shim = (seconds) => {
    const bin = join(base, `bin-${seconds}`);
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *show-toplevel*) sleep ${seconds};; esac\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
    return { PATH: `${bin}:${process.env.PATH}` };
  };
  assert.match(event('claude', 'continue', { env: shim(3) }), /larch-3/);
  const stalled = rawEvent('claude', 'continue', { env: shim(6), session: claudeSession.replace('a4ee', 'c4ee') });
  assert.equal(stalled.decision, 'block');
  assert.match(stalled.reason, /No handoff .* \(Git did not respond in time\)/);
});

test('a takeover that only produced a provider error can be retried', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event, rawEvent } = setup(t);
  const transcript = (sid, reply, apiError) => {
    const path = join(base, `${sid}.jsonl`);
    const common = { sessionId: sid, cwd: project, isSidechain: false, userType: 'external', version: '2.1.92' };
    const lines = [
      { ...common, type: 'user', uuid: `${sid}-u`, parentUuid: null, timestamp: new Date().toISOString(), message: { role: 'user', content: 'continue' } },
      { ...common, type: 'assistant', uuid: `${sid}-a`, parentUuid: `${sid}-u`, timestamp: new Date().toISOString(),
        ...(apiError ? { isApiErrorMessage: true, error: 'authentication_failed' } : {}),
        message: { id: `msg-${sid}`, type: 'message', role: 'assistant', model: 'synthetic', content: [{ type: 'text', text: reply }] } },
    ];
    writeFileSync(path, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
    return path;
  };
  event('codex', 'Investigate the purple task.');
  const failed = transcript(claudeSession, 'Not logged in · Please run /login', true);
  assert.match(event('claude', 'continue', { transcript: failed }), /purple/);
  // A duplicate hook for the same prompt must not hand over twice.
  assert.equal(event('claude', 'continue', { transcript: failed }), '');
  // A retry is a new prompt, which the client records before running hooks.
  appendFileSync(failed, JSON.stringify({ type: 'user', sessionId: claudeSession, cwd: project, uuid: 'retry', message: { role: 'user', content: 'continue' } }) + '\n');
  assert.match(event('claude', 'continue', { transcript: failed }), /purple/);
  // The retry fails at sign-in too, so another chat may take the task.
  appendFileSync(failed, readFileSync(failed, 'utf8').split('\n')[1] + '\n');

  const second = claudeSession.replace('a4ee', 'c4ee');
  const working = transcript(second, 'Looking at the purple task now.', false);
  const [request, reply] = readFileSync(working, 'utf8').trim().split('\n');
  writeFileSync(working, request + '\n');
  assert.match(event('claude', 'continue', { session: second, transcript: working }), /purple/);
  // That receiving model then answers for real, which settles the takeover.
  appendFileSync(working, reply + '\n');
  const third = rawEvent('claude', 'continue', { session: claudeSession.replace('a4ee', 'd4ee') });
  assert.match(third.reason, /No handoff from the other client was loaded/);
});

test('a Codex takeover that stopped at a usage limit can be retried', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  event('claude', 'Investigate the teal task.');
  const rollout = join(base, `rollout-${codexSession}.jsonl`);
  writeFileSync(rollout, [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    { type: 'response_item', metadata: { user_input_order: 1 }, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'continue' }] } },
    { type: 'event_msg', payload: { type: 'error', message: "You've hit your usage limit." } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  assert.match(event('codex', 'continue', { transcript: rollout }), /teal/);
  assert.equal(event('codex', 'continue', { transcript: rollout }), '');
  appendFileSync(rollout, JSON.stringify({ type: 'response_item', metadata: { user_input_order: 2 }, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'continue' }] } }) + '\n');
  assert.match(event('codex', 'continue', { transcript: rollout }), /teal/);
});

test('the device hook scopes by checkout and de-duplicates a concurrent project hook', { skip: !pythonAvailable }, async (t) => {
  const { base, project, unrelated, event, asyncEvent } = setup(t);
  const device = { repo: '--current-checkout' };
  const subdir = join(project, 'subdir');
  mkdirSync(subdir);
  assert.equal(event('codex', 'Release marker mountain-571.', device), '');
  assert.equal(event('codex', 'Release marker river-813.', { ...device, cwd: unrelated }), '');
  assert.equal(event('claude', 'continue', { ...device, cwd: base }), '');

  const results = await Promise.all([
    asyncEvent('claude', 'continue', { ...device, cwd: subdir }),
    asyncEvent('claude', 'continue', { cwd: subdir }),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.match(results.join(''), /mountain-571/);
  assert.doesNotMatch(results.join(''), /river-813/);
  assert.match(event('claude', 'continue', { ...device, cwd: unrelated }), /river-813/);
});

test('the skill installer adds the completion hook once and preserves existing settings', { skip: !voyagerAvailable }, (t) => {
  const { base, project } = setup(t);
  const codex = join(base, 'codex-settings');
  const claude = join(base, 'claude-settings');
  mkdirSync(codex);
  mkdirSync(claude);
  const alternate = { type: 'command', command: 'echo other-hook' };
  writeFileSync(join(codex, 'hooks.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [alternate] }] } }));
  writeFileSync(join(claude, 'settings.json'), JSON.stringify({ model: 'fixture-model' }));
  const env = { ...process.env, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude };
  const status = () => spawnSync(process.execPath, [installer, '--status', project], { env, encoding: 'utf8' });
  assert.equal(status().status, 1);
  assert.match(status().stdout, /missing runnable UserPromptSubmit and Stop/);
  const entryPoint = spawnSync(python, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).stdout.trim();
  for (let attempt = 0; attempt < 2; attempt++) {
    execFileSync(process.execPath, [installer, '--all-checkouts', entryPoint], { env });
  }
  const codexSettings = JSON.parse(readFileSync(join(codex, 'hooks.json'), 'utf8'));
  const claudeSettings = JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8'));
  const configured = status();
  assert.equal(configured.status, 0);
  assert.match(configured.stdout, /codex: both hooks are configured/);
  assert.match(configured.stdout, /claude: both hooks are configured/);
  assert.deepEqual(JSON.parse(readFileSync(join(codex, 'hooks.json'), 'utf8')), codexSettings);
  assert.equal(claudeSettings.model, 'fixture-model');
  assert.deepEqual(codexSettings.hooks.Stop[0].hooks, [alternate]);
  for (const settings of [codexSettings, claudeSettings]) {
    for (const name of ['UserPromptSubmit', 'Stop']) {
      const managed = settings.hooks[name].flatMap((entry) => entry.hooks)
        .filter((hook) => hook.command.includes('continue-on-switch.py'));
      assert.equal(managed.length, 1);
      assert.match(managed[0].command, /--current-checkout/);
    }
  }
});

test('title selection disambiguates without an ID and status counts stay in the checkout', { skip: !pythonAvailable }, (t) => {
  const { project, unrelated, event, rawEvent } = setup(t);
  event('codex', 'Release export timestamps.');
  event('codex', 'Release export ordering.', { session: secondSession });
  event('codex', 'Unrelated sensitive task title.', { cwd: unrelated, repo: unrelated });
  const status = rawEvent('claude', 'handoff status');
  assert.equal(status.decision, 'block');
  assert.match(status.reason, /Recorded tasks here: 2.*From the other client: 2/);
  assert.doesNotMatch(status.reason, /Unrelated sensitive task title/);
  const ambiguous = rawEvent('claude', 'continue task Release export');
  assert.equal(ambiguous.decision, 'block');
  assert.match(ambiguous.reason, /Release export timestamps/);
  assert.match(ambiguous.reason, /Release export ordering/);
  assert.match(event('claude', 'continue task release EXPORT timestamps.'), /62c32888/);
  assert.match(rawEvent('claude', 'continue task Release export ordering').reason, /fresh chat/);
  execFileSync('git', ['-C', project, 'symbolic-ref', 'HEAD', 'refs/heads/unrelated']);
  assert.match(rawEvent('claude', 'check handoff setup').reason, /Recorded tasks here: 0/);
});

test('two active tasks require a choice and an existing session stays bound to its task', { skip: !pythonAvailable }, (t) => {
  const { rawEvent, event } = setup(t);
  event('codex', 'Investigate the purple task.');
  event('codex', 'Investigate the orange task.', { session: secondSession });
  const choice = rawEvent('claude', 'continue');
  assert.equal(choice.decision, 'block');
  assert.match(choice.reason, /62c32888.*purple/);
  assert.match(choice.reason, /dab3a1d9.*orange/);
  assert.equal(choice.hookSpecificOutput, undefined);
  assert.match(event('claude', 'continue task 62c32888'), /purple/);
  event('codex', 'A new orange update.', { session: secondSession });
  assert.equal(event('claude', 'continue'), '');
  const attempt = rawEvent('claude', 'continue task dab3a1d9');
  assert.equal(attempt.decision, 'block');
  assert.match(attempt.reason, /fresh chat/);
});

test('a chat bound on one branch does not adopt another branch task after a switch', { skip: !pythonAvailable }, (t) => {
  const { project, rawEvent, event } = setup(t);
  event('codex', 'Investigate the purple task.');
  assert.match(event('claude', 'continue'), /purple/);
  execFileSync('git', ['-C', project, 'symbolic-ref', 'HEAD', 'refs/heads/other-task']);
  event('codex', 'Investigate the orange task.', { session: secondSession });
  assert.equal(event('claude', 'continue'), '');
  const attempt = rawEvent('claude', 'continue task dab3a1d9');
  assert.equal(attempt.decision, 'block');
  assert.match(attempt.reason, /fresh chat/);
});

test('detached checkouts are scoped by commit and a rebase keeps its branch', { skip: !pythonAvailable }, (t) => {
  const { project, event } = setup(t);
  const git = (...argv) => execFileSync('git', ['-C', project, ...argv], { encoding: 'utf8' }).trim();
  const commit = (message) => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test',
    'commit', '-q', '--allow-empty', '-m', message);
  commit('first');
  commit('second');
  const branch = git('symbolic-ref', '--short', 'HEAD');
  git('checkout', '-q', '--detach', 'HEAD~1');
  event('codex', 'Inspect the first commit marker cedar-118.');
  git('checkout', '-q', '--detach', branch);
  assert.doesNotMatch(event('claude', 'continue'), /cedar-118/);
  git('checkout', '-q', '--detach', 'HEAD~1');
  assert.match(event('claude', 'continue'), /cedar-118/);

  git('checkout', '-q', branch);
  event('codex', 'Rebase marker birch-907.', { session: secondSession });
  git('checkout', '-q', '--detach', 'HEAD~1');
  const rebase = join(project, '.git', 'rebase-merge');
  mkdirSync(rebase);
  writeFileSync(join(rebase, 'head-name'), `refs/heads/${branch}\n`);
  assert.match(event('claude', 'continue', { session: claudeSession.replace('a4ee', 'b4ee') }), /birch-907/);
});

test('a real failed test and dirty file survive beyond 48 hours and transcript deletion', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event, rawEvent } = setup(t);
  const git = (...argv) => execFileSync('git', ['-C', project, ...argv]);
  const modulePath = join(project, 'flags.mjs');
  const testFile = join(project, 'flags.test.mjs');
  const goal = 'Deduplicate flags case-insensitively while preserving first spelling.';
  writeFileSync(modulePath, 'export const flags = (values) => [...new Set(values)];\n');
  writeFileSync(testFile, [
    "import assert from 'node:assert/strict';",
    "import { flags } from './flags.mjs';",
    "assert.deepEqual(flags(['Beta', 'beta']), ['Beta']);",
  ].join('\n'));
  git('add', 'flags.mjs', 'flags.test.mjs');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Flag test fixture');
  writeFileSync(modulePath, 'export const flags = (values) => [...new Set(values.map(x => x.toLowerCase()))];\n');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const testResult = spawnSync(process.execPath, ['--test', 'flags.test.mjs'], { cwd: project, encoding: 'utf8', env });
  assert.equal(testResult.status, 1);

  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const lines = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: goal }] } },
    { type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'test1', arguments: JSON.stringify({ cmd: 'node --test flags.test.mjs' }) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'test1', output: `Exit code: 1\nOutput:\n${testResult.stdout}\napi_key=synthetic-private\n` } },
  ];
  writeFileSync(transcript, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  event('codex', goal, { transcript });
  const state = join(base, 'state', readdirSync(join(base, 'state'))[0]);
  const source = join(state, readdirSync(state).find((file) => file.startsWith('codex-')));
  const saved = JSON.parse(readFileSync(source, 'utf8'));
  writeFileSync(source, JSON.stringify({ ...saved, updated: Date.now() / 1000 - 90 * 86_400 }));
  const listing = rawEvent('claude', 'list handoff tasks');
  assert.match(listing.reason, /62c32888.*first spelling/);
  const handoff = event('claude', 'continue');
  assert.match(handoff, /first spelling/);
  assert.match(handoff, /flags\.mjs/);
  assert.match(handoff, /Recorded test outcome:.*node --test flags\.test\.mjs.*"exit": 1/);
  assert.doesNotMatch(handoff, /synthetic-private/);
  assert.ok(Buffer.byteLength(handoff) <= 4096);

  rmSync(transcript);
  assert.match(event('codex', 'continue'), /Recorded test outcome:.*"exit": 1/);
});

test('three switches retain the original decision and interrupted tool evidence', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const goal = 'Implement the export.';
  const decision = 'Preserve all original timestamps.';
  const codexLog = join(base, `rollout-${codexSession}.jsonl`);
  const claudeLog = join(base, `${claudeSession}.jsonl`);
  const claudeRow = (role, text) => ({
    type: role, cwd: project, sessionId: claudeSession,
    message: { role, content: [{ type: 'text', text }] },
  });
  const writeLog = (path, rows) => writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  event('codex', goal, { transcript: codexLog });
  event('codex', decision, { transcript: codexLog });
  event('codex', 'Test the export.', { transcript: codexLog });
  writeLog(codexLog, [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    ...[goal, decision, 'Test the export.'].map((text, order) => ({
      type: 'response_item', metadata: { user_input_order: order },
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
    })),
    { type: 'response_item', payload: { type: 'function_call', name: 'write_export', call_id: 'one', arguments: '{"private":"synthetic-private-args"}' } },
  ]);
  writeLog(claudeLog, [claudeRow('user', 'continue'), claudeRow('assistant', 'The export check is red.')]);
  const first = event('claude', 'continue', { transcript: claudeLog });
  assert.match(first, /original timestamps/);
  assert.match(first, /write_export.*unconfirmed/);
  rmSync(codexLog);
  event('claude', 'Check the output path.', { transcript: claudeLog });
  const second = event('codex', 'continue', { session: secondSession });
  assert.match(second, /Continue task 62c32888/);
  assert.match(second, /original timestamps/);
  assert.match(second, /export check is red/);
  assert.match(second, /write_export.*unconfirmed/);
  assert.doesNotMatch(second, /synthetic-private-args/);
  rmSync(claudeLog);
  const third = event('claude', 'continue', { session: claudeSession.replace('a4ee', 'b4ee') });
  assert.match(third, /original timestamps/);
  assert.match(third, /export check is red/);
  assert.ok(Buffer.byteLength(third) <= 4096);
});

test('a Stop hook checkpoints completed work before the first transfer', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const entries = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    { type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'check', arguments: '{"cmd":"npm test"}' } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'check', output: 'Exit code: 1\nAssertion: timestamp was replaced' } },
  ];
  event('codex', 'Implement the export.', { transcript });
  writeFileSync(transcript, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  assert.equal(event('codex', undefined, {
    hook: 'Stop', transcript, final: [
      'Decision: keep the original timestamps.',
      'Fixture DSN postgres://guest:synthetic-dsn-value@fixture.invalid/test.',
      'api_key=synthetic-credential-line',
    ].join('\n'),
  }), '');
  const state = join(base, 'state', readdirSync(join(base, 'state'))[0]);
  const source = join(state, readdirSync(state).find((file) => file.startsWith('codex-')));
  assert.doesNotMatch(readFileSync(source, 'utf8'), /synthetic-credential-line|synthetic-dsn-value/);
  rmSync(transcript);
  const handoff = event('claude', 'continue');
  assert.match(handoff, /original timestamps/);
  assert.match(handoff, /Recorded test outcome:.*npm test.*timestamp was replaced/);
  assert.match(handoff, /Tool state is unknown/);
  assert.match(handoff, /postgres:\/\/\[redacted\]@fixture\.invalid/);
  assert.doesNotMatch(handoff, /synthetic-credential-line|synthetic-dsn-value/);
});

test('a late terminal tool result clears only its own unfinished request', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const transcript = join(base, 'rollout-' + codexSession + '.jsonl');
  const call = (name, call_id) => ({ type: 'response_item', payload: { type: 'function_call', name, call_id, arguments: '{}' } });
  const records = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    call('complete_later', 'late'),
    call('still_running', 'pending'),
  ];
  writeFileSync(transcript, records.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  event('codex', 'Check the two operations.', { transcript });
  const first = event('claude', 'continue');
  assert.match(first, /complete_later.*unconfirmed/);
  assert.match(first, /still_running.*unconfirmed/);
  writeFileSync(join(project, 'operation-receipt.txt'), 'The completed operation wrote this receipt once.');
  appendFileSync(transcript, JSON.stringify({
    type: 'response_item',
    payload: { type: 'function_call_output', call_id: 'late', output: 'Exit code: 0' },
  }) + '\n');
  event('claude', 'Check existing receipts before retrying.');
  const next = event('codex', 'continue', { session: secondSession });
  assert.doesNotMatch(next, /Tool request to check:.*complete_later/);
  assert.match(next, /still_running.*unconfirmed/);
  assert.match(next, /operation-receipt.txt/);
});

test('quota interruption hands over dirty files and unconfirmed tool requests without their arguments', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  writeFileSync(join(project, 'partly-written.txt'), 'this file already exists');
  const native = (payload) => ({ type: 'response_item', payload });
  const entries = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    native({ type: 'function_call', name: 'apply_patch', call_id: 'incomplete', arguments: '{"patch":"very private raw argument"}' }),
    native({ type: 'function_call', name: 'exec_command', call_id: 'background', arguments: '{"cmd":"node --test flags.test.mjs"}' }),
    native({ type: 'function_call_output', call_id: 'background', output: 'Process running with session ID 123' }),
    native({ type: 'function_call', name: 'finished_tool', call_id: 'complete', arguments: '{}' }),
    native({ type: 'function_call_output', call_id: 'complete', output: 'Exit code: 0\nOutput:\ncomplete' }),
    native({ type: 'function_call', name: 'external_service', call_id: 'quota', arguments: '{"body":"very private raw argument"}' }),
    native({ type: 'function_call_output', call_id: 'quota', output: 'Exit code: 1\nOutput:\nHTTP 429 Too Many Requests' }),
    { type: 'event_msg', payload: { type: 'error', message: '429 quota error' } },
  ];
  writeFileSync(transcript, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  event('codex', 'Finish the file update.', { transcript });
  const handoff = event('claude', 'continue');
  assert.match(handoff, /partly-written\.txt/);
  assert.match(handoff, /Tool effects need verification.*Check the actual process/);
  assert.match(handoff, /Tool request to check:.*apply_patch.*unconfirmed/);
  assert.match(handoff, /Tool request to check:.*node --test flags\.test\.mjs/);
  assert.match(handoff, /Tool request to check:.*external_service.*quota error/);
  assert.doesNotMatch(handoff, /very private raw argument|finished_tool|Tool state is unknown/);
});

test('unconfirmed tool requests beyond the shown three are counted', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const lines = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    ...[1, 2, 3, 4, 5].map((n) => ({ type: 'response_item', payload: { type: 'function_call', name: `tool_${n}`, call_id: `open${n}`, arguments: '{}' } })),
  ];
  writeFileSync(transcript, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  event('codex', 'Run the five tools.', { transcript });
  const handoff = event('claude', 'continue');
  assert.match(handoff, /2 earlier tool requests are also unconfirmed/);
  assert.match(handoff, /tool_5/);
  assert.doesNotMatch(handoff, /tool_1/);
});

test('unfinished commands are named without arguments and provider rate limits are flagged', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event } = setup(t);
  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const call = (id, cmd) => ({ type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: id, arguments: JSON.stringify({ cmd }) } });
  const lines = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    call('charge', 'curl -X POST https://api.example.test/charge-private-path'),
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'charge', output: 'Exit code: 1\nOutput:\n{"type":"error","error":{"type":"rate_limit_error"}}' } },
    call('push', 'git push --force origin private-branch-name'),
  ];
  writeFileSync(transcript, lines.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  event('codex', 'Charge and push marker ash-2.', { transcript });
  const handoff = event('claude', 'continue');
  assert.match(handoff, /Tool request to check: \{"tool": "exec_command", "status": "quota error", "command": "curl"\}/);
  assert.match(handoff, /Tool request to check: \{"tool": "exec_command", "status": "unconfirmed", "command": "git push"\}/);
  assert.doesNotMatch(handoff, /charge-private-path|private-branch-name|--force/);
});

test('legacy state and a reused native transcript cannot cross Git branches', { skip: !voyagerAvailable }, (t) => {
  const { base, project, event, rawEvent } = setup(t);
  rawEvent('claude', 'list handoff tasks');
  const state = join(base, 'state', readdirSync(join(base, 'state'))[0]);
  writeFileSync(join(state, 'codex.json'), JSON.stringify({
    session_id: secondSession, updated: Date.now() / 1000, prompt: 'legacy branchless topic',
    transcript: null,
  }));
  assert.doesNotMatch(event('claude', 'continue'), /legacy branchless topic/);

  const transcript = join(base, `rollout-${codexSession}.jsonl`);
  const lines = [
    { type: 'session_meta', payload: { id: codexSession, cwd: project, source: 'cli' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'prior branch transcript only' }] } },
  ];
  writeFileSync(transcript, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  event('codex', 'Original branch work', { transcript });
  execFileSync('git', ['-C', project, 'symbolic-ref', 'HEAD', 'refs/heads/other-task']);
  event('codex', 'Current branch work', { transcript });
  const handoff = event('claude', 'continue');
  assert.match(handoff, /Current branch work/);
  assert.match(handoff, /Tool state is unknown/);
  assert.doesNotMatch(handoff, /Original branch work|prior branch transcript only|legacy branchless topic/);
});
