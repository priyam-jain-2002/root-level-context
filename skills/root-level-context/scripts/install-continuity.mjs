import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const [projectArg, pythonArg, option, model, ...rest] = process.argv.slice(2);
const ollama = option === '--ollama' && /^[a-z0-9._-]+:[a-z0-9._-]+$/i.test(model ?? '')
  && !/(?:^|[:-])cloud(?:$|[:-])/i.test(model);
if (!projectArg || !pythonArg || !isAbsolute(pythonArg) || rest.length ||
    ((option || model) && !ollama)) {
  throw new Error('Usage: npm run install-continuity -- CHECKOUT /absolute/path/to/venv/bin/python [--ollama LOCAL_MODEL]');
}
const git = (directory, ...args) => execFileSync('git', ['-C', directory, ...args], {
  encoding: 'utf8',
}).trim();
const project = await realpath(git(projectArg, 'rev-parse', '--show-toplevel'));
const hook = fileURLToPath(new URL('./continue-on-switch.py', import.meta.url));

// Keep the venv entry point. Resolving its symlink would discard the venv.
execFileSync(pythonArg, ['-c', 'from importlib.metadata import version; assert version("voyager") == "1.6.1"; from voyager.adapters import codex, claude']);

const quote = (part) => "'" + part.replaceAll("'", "'\"'\"'") + "'";
const configs = [
  { relative: '.codex/hooks.json', provider: 'codex' },
  { relative: '.claude/settings.local.json', provider: 'claude' },
];

async function localFile(path) {
  try {
    if (!(await lstat(path)).isFile()) throw new Error(`Expected a regular file: ${path}`);
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }
}

function setAbsentOrSame(data, key, value) {
  if (Object.hasOwn(data, key) && data[key] !== value) {
    throw new Error(`Existing Claude Code setting ${key} conflicts with --ollama.`);
  }
  data[key] = value;
}

const changes = [];
for (const { relative, provider } of configs) {
  if (git(project, 'ls-files', '--', relative)) {
    throw new Error(`The checkout tracks ${relative}. Add the hook to that file explicitly.`);
  }
  const path = join(project, relative);
  const actualDirectory = await realpath(dirname(path)).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return dirname(path);
  });
  if (actualDirectory !== dirname(path)) throw new Error(`Expected a local directory: ${dirname(path)}`);
  const previous = await localFile(path);
  const data = previous ? JSON.parse(previous) : {};
  const before = JSON.stringify(data);
  const command = [pythonArg, hook, provider, project].map(quote).join(' ');
  const entries = (data.hooks ??= {}).UserPromptSubmit ??= [];
  if (!entries.some((entry) => entry.hooks?.some((handler) => handler.command === command))) {
    entries.push({ hooks: [{ type: 'command', command, timeout: 8 }] });
  }
  if (provider === 'claude' && ollama) {
    const env = data.env ??= {};
    setAbsentOrSame(env, 'ANTHROPIC_BASE_URL', 'http://127.0.0.1:11434');
    setAbsentOrSame(env, 'ANTHROPIC_API_KEY', 'ollama');
    setAbsentOrSame(env, 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', '1');
    setAbsentOrSame(data, 'model', model);
  }
  if (JSON.stringify(data) !== before) {
    changes.push({ path, previous, content: JSON.stringify(data, null, 2) + '\n' });
  }
}

const codexLayer = '.codex/config.toml';
const codexLayerPath = join(project, codexLayer);
const layerMarker = '# Local configuration layer for root-level-context.\n';
const existingLayer = await localFile(codexLayerPath);
const excludedFiles = configs.map(({ relative }) => relative);
if (!git(project, 'ls-files', '--', codexLayer) && (!existingLayer || existingLayer === layerMarker)) {
  excludedFiles.push(codexLayer);
  if (!existingLayer) changes.push({ path: codexLayerPath, previous: '', content: layerMarker });
}

const exclude = git(project, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
const excludes = await localFile(exclude);
const missing = excludedFiles.map((relative) => '/' + relative)
  .filter((line) => !excludes.split('\n').includes(line));
if (missing.length) {
  const separator = excludes && !excludes.endsWith('\n') ? '\n' : '';
  changes.unshift({ path: exclude, previous: excludes, content: excludes + separator + missing.join('\n') + '\n' });
}

for (const { path, previous, content } of changes) {
  await mkdir(dirname(path), { recursive: true });
  const temp = join(dirname(path), `.root-level-context-${randomUUID()}`);
  await writeFile(temp, content, { mode: 0o600, flag: 'wx' });
  try {
    if (await localFile(path) !== previous) throw new Error(`File changed during setup: ${path}`);
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
console.log(`Automatic continuity configured for ${project}`);
