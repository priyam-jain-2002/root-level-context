import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../skills/root-level-context/scripts/handoff.mjs', import.meta.url));
const mcp = fileURLToPath(new URL('../skills/root-level-context/scripts/mcp.mjs', import.meta.url));

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'root-level-context-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = join(directory, 'store');
  const file = join(directory, 'input.md');
  await writeFile(file, 'Goal: record a fictional release\nNext: use marker lilac-741');
  const env = { ...process.env, ROOT_LEVEL_CONTEXT_DIR: store };
  const run = (...args) => exec(process.execPath, [cli, ...args], { env });
  return { directory, store, file, env, run };
}

test('save, read and prompt stay in the named task and create owner-only files', async (t) => {
  const { store, file, run } = await fixture(t);
  await assert.rejects(run('read', 'example'), { code: 3 });
  await run('save', 'example', file);
  const { stdout } = await run('read', 'example');
  assert.match(stdout, /lilac-741/);
  const prompt = await run('prompt', 'example', 'What is the marker?');
  assert.match(prompt.stdout, /"task":"example".*lilac-741/);
  assert.match(prompt.stdout, /What is the marker\?\n$/);
  assert.equal((await lstat(store)).mode & 0o777, 0o700);
  assert.equal((await lstat(join(store, 'example.md'))).mode & 0o777, 0o600);
  await assert.rejects(run('read', 'other-task'), { code: 3 });
});

test('oversized, empty and invalid UTF-8 inputs preserve the last checkpoint', async (t) => {
  const { store, file, run } = await fixture(t);
  await run('save', 'example', file);
  await writeFile(file, '🚧'.repeat(1024));
  await run('save', 'max-size', file);
  assert.equal((await lstat(join(store, 'max-size.md'))).size, 4096);
  for (const input of ['🚧'.repeat(1025), '  ', Buffer.from([0xff]), 'hello\0world']) {
    await writeFile(file, input);
    await assert.rejects(run('save', 'example', file), { code: 1 });
    assert.match((await run('read', 'example')).stdout, /lilac-741/);
  }
  await assert.rejects(run('save', '../escape', file), { code: 1 });
  await writeFile(join(store, 'example.md'), 'x'.repeat(4097));
  await assert.rejects(run('read', 'example'), { code: 1 });
});

test('paths in worktrees and unsafe checkpoint files are rejected', async (t) => {
  const { directory, store, file, env, run } = await fixture(t);
  const checkout = join(directory, 'checkout');
  await mkdir(checkout);
  await writeFile(join(checkout, '.git'), 'gitdir: /example/worktrees/checkout');
  const alias = join(directory, 'alias');
  await symlink(checkout, alias);
  const nestedStore = join(alias, 'nested', 'store');
  await assert.rejects(
    exec(process.execPath, [cli, 'save', 'example', file], { env: { ...env, ROOT_LEVEL_CONTEXT_DIR: nestedStore } }),
    { code: 1 },
  );
  await assert.rejects(lstat(join(checkout, 'nested')), { code: 'ENOENT' });
  await run('save', 'example', file);
  await chmod(join(store, 'example.md'), 0o644);
  await assert.rejects(run('read', 'example'), { code: 1 });
  await symlink(file, join(store, 'linked.md'));
  await assert.rejects(run('read', 'linked'), { code: 1 });
});

test('concurrent saves leave one complete checkpoint', async (t) => {
  const { directory, file, run } = await fixture(t);
  const other = join(directory, 'other.md');
  const otherNote = 'Next: check fictional release violet-339';
  await writeFile(other, otherNote);
  const original = 'Goal: record a fictional release\nNext: use marker lilac-741';
  await Promise.all([run('save', 'example', file), run('save', 'example', other)]);
  assert.ok([original, otherNote].includes((await run('read', 'example')).stdout.trim()));
});

test('the real stdio MCP client can read only its configured task', async (t) => {
  const { directory, file, env, run } = await fixture(t);
  const other = join(directory, 'other.md');
  await writeFile(other, 'A separate checkpoint: private-341');
  await run('save', 'example', file);
  await run('save', 'other-task', other);
  const client = new Client({ name: 'test', version: '0.1.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [mcp, 'example'], env });
  t.after(() => client.close());
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ['read_handoff']);
  assert.equal(tools[0].annotations.readOnlyHint, true);
  const result = await client.callTool({ name: 'read_handoff', arguments: {} });
  assert.equal(result.isError, undefined);
  assert.match(JSON.parse(result.content[0].text).note, /lilac-741/);
  const override = await client.callTool({ name: 'read_handoff', arguments: { task: 'other-task' } });
  assert.doesNotMatch(JSON.stringify(override), /private-341/);
});
