import { execFileSync, spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const [projectArg, ...args] = process.argv.slice(2);
const checking = projectArg === '--status';
const usage = 'Usage: install-continuity.mjs CHECKOUT [PYTHON] [--ollama LOCAL_MODEL], --all-checkouts [PYTHON], or --status [CHECKOUT]';
if (projectArg === '--help') {
  console.log(usage);
  process.exit(0);
}
const explicitPython = !checking && args[0] && !args[0].startsWith('--') ? args.shift() : undefined;
const [option, model, ...rest] = args;
const deviceWide = projectArg === '--all-checkouts';
const ollama = option === '--ollama' && /^[a-z0-9._-]+:[a-z0-9._-]+$/i.test(model ?? '')
  && !/(?:^|[:-])cloud(?:$|[:-])/i.test(model);
if (!projectArg || (checking ? args.length > 1 : (
  (explicitPython && !isAbsolute(explicitPython)) || rest.length ||
    ((option || model) && (!ollama || deviceWide))
))) {
  throw new Error(usage);
}
const git = (directory, ...args) => execFileSync('git', ['-C', directory, ...args], {
  encoding: 'utf8',
}).trim();
const directory = checking ? option ?? process.cwd() : projectArg;
let project = null;
if (!deviceWide) {
  try {
    project = await realpath(git(directory, 'rev-parse', '--show-toplevel'));
  } catch (error) {
    throw new Error('Open a local Git checkout or supply its path.', { cause: error });
  }
}
const hook = fileURLToPath(new URL('./continue-on-switch.py', import.meta.url));

// Keep the venv entry point. Resolving its symlink would discard the venv.
const probe = 'from importlib.metadata import version; assert version("voyager") == "1.6.1"; from voyager.adapters import codex, claude';
const data = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
if (!isAbsolute(data)) throw new Error('XDG_DATA_HOME must be absolute.');
const runtime = join(data, 'root-level-context', 'voyager-venv');
const pythonArg = explicitPython ?? join(runtime, 'bin', 'python');
const quote = (part) => "'" + part.replaceAll("'", "'\"'\"'") + "'";
const hookEvents = ['UserPromptSubmit', 'Stop'];
const configs = [
  {
    relative: '.codex/hooks.json', provider: 'codex',
    userPath: join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'hooks.json'),
  },
  {
    relative: '.claude/settings.local.json', provider: 'claude',
    userPath: join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json'),
  },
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

if (checking) {
  console.log('Checkout: ' + project);
  for (const { relative, provider, userPath } of configs) {
    const events = new Set();
    try {
      for (const [path, scope] of [[userPath, '--current-checkout'], [join(project, relative), project]]) {
        const configured = await localFile(path);
        if (!configured) continue;
        const { hooks = {} } = JSON.parse(configured);
        const ending = ' ' + [hook, provider, scope].map(quote).join(' ');
        for (const event of hookEvents) {
          for (const entry of hooks[event] ?? []) {
            for (const handler of entry.hooks ?? []) {
              if (handler.type !== 'command' || !handler.command?.endsWith(ending)) continue;
              const prefix = handler.command.slice(0, -ending.length);
              if (!prefix.startsWith("'") || !prefix.endsWith("'")) continue;
              const interpreter = prefix.slice(1, -1).replaceAll("'\"'\"'", "'");
              if (isAbsolute(interpreter)) {
                try {
                  await access(interpreter, constants.X_OK);
                  events.add(event);
                } catch {
                  // A moved or missing runtime cannot execute this registered hook.
                }
              }
            }
          }
        }
      }
    } catch {
      console.log(provider + ': could not read the local hook settings.');
      process.exitCode = 1;
      continue;
    }
    const missing = hookEvents.filter((event) => !events.has(event));
    if (missing.length) {
      console.log(provider + ': missing runnable ' + missing.join(' and ') + '; run skill setup once.');
      process.exitCode = 1;
    } else {
      console.log(provider + ': both hooks are configured.');
    }
  }
  console.log('In each local client, type handoff status to verify execution and see this checkout’s task counts.');
  process.exit();
}

if (!explicitPython && spawnSync(pythonArg, ['-c', probe]).status !== 0) {
  const system = [
    process.env.ROOT_LEVEL_CONTEXT_PYTHON, 'python3', 'python3.12', 'python3.13', 'python3.14', 'python3.11', 'python3.10',
  ].find((candidate) => candidate &&
    spawnSync(candidate, ['-c', 'import sys; sys.exit(sys.version_info < (3, 10))']).status === 0);
  if (!system) throw new Error('Install Python 3.10+ or set ROOT_LEVEL_CONTEXT_PYTHON to its path.');
  await mkdir(dirname(runtime), { recursive: true, mode: 0o700 });
  execFileSync(system, ['-m', 'venv', runtime], { stdio: 'inherit' });
  const requirements = fileURLToPath(new URL('./voyager.requirements.txt', import.meta.url));
  execFileSync(pythonArg, ['-m', 'pip', 'install', '--no-deps', '-r', requirements], { stdio: 'inherit' });
}
execFileSync(pythonArg, ['-c', probe]);

function setAbsentOrSame(data, key, value) {
  if (Object.hasOwn(data, key) && data[key] !== value) {
    throw new Error(`Existing Claude Code setting ${key} conflicts with --ollama.`);
  }
  data[key] = value;
}

const changes = [];
for (const { relative, provider, userPath } of configs) {
  if (project && git(project, 'ls-files', '--', relative)) {
    throw new Error(`The checkout tracks ${relative}. Add the hook to that file explicitly.`);
  }
  const path = project ? join(project, relative) : userPath;
  if (!isAbsolute(path)) throw new Error('The hook configuration path must be absolute.');
  const actualDirectory = await realpath(dirname(path)).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return dirname(path);
  });
  if (actualDirectory !== dirname(path)) throw new Error(`Expected a local directory: ${dirname(path)}`);
  const previous = await localFile(path);
  const data = previous ? JSON.parse(previous) : {};
  const before = JSON.stringify(data);
  const command = [pythonArg, hook, provider, project ?? '--current-checkout'].map(quote).join(' ');
  for (const event of hookEvents) {
    const entries = (data.hooks ??= {})[event] ??= [];
    if (!entries.some((entry) => entry.hooks?.some((handler) => handler.command === command))) {
      entries.push({ hooks: [{ type: 'command', command, timeout: 8 }] });
    }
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

if (project) {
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
console.log(`Automatic continuity configured for ${project ?? 'all local Git checkouts'}`);
