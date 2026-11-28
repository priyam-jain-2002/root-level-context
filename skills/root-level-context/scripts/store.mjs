import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const MAX_BYTES = 4096;
const SCOPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function validateScope(scope) {
  if (!scope || scope.length > 64 || !SCOPE.test(scope)) {
    throw new Error('Use an explicit task ID of up to 64 lowercase letters, digits or single hyphens between words.');
  }
}

function storePath() {
  const base = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  const path = process.env.ROOT_LEVEL_CONTEXT_DIR || join(base, 'root-level-context');
  if (!isAbsolute(path)) throw new Error('The context store path must be absolute.');
  return resolve(path);
}

async function existingAncestor(path) {
  // Resolve symlinks before checking for a Git checkout, even with an absent store.
  try {
    return await realpath(path);
  } catch (error) {
    if (error.code !== 'ENOENT' || path === dirname(path)) throw error;
    return existingAncestor(dirname(path));
  }
}

async function rejectGitTree(path) {
  for (let directory = path; ; directory = dirname(directory)) {
    try {
      await lstat(join(directory, '.git'));
      throw new Error('Keep the context store outside Git working trees.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (dirname(directory) === directory) return;
  }
}

async function checkpointPath(scope, create = false) {
  validateScope(scope);
  const directory = storePath();
  await rejectGitTree(await existingAncestor(directory));
  if (create) await mkdir(directory, { mode: 0o700, recursive: true });
  let info;
  try {
    info = await lstat(directory);
  } catch (error) {
    if (error.code === 'ENOENT' && !create) return null;
    throw error;
  }
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw new Error('The context store must be an owner-only directory (chmod 700).');
  }
  return join(directory, `${scope}.md`);
}

export async function readNote(stream) {
  let length = 0;
  const chunks = [];
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > MAX_BYTES) throw new Error(`Checkpoint exceeds ${MAX_BYTES} UTF-8 bytes. Shorten it and retry.`);
    chunks.push(chunk);
  }
  const note = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).trim();
  if (!note) throw new Error('Checkpoint is empty.');
  if (note.includes('\0')) throw new Error('Checkpoint must be UTF-8 text without NUL bytes.');
  return note;
}

export async function readCheckpoint(scope) {
  const path = await checkpointPath(scope);
  if (!path) return null;

  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid() || (info.mode & 0o077)) {
      throw new Error('Checkpoint must be an owner-only regular file (chmod 600).');
    }
    if (info.size > MAX_BYTES) throw new Error('Checkpoint exceeds the store limit.');
    // The bounded read also covers changes after stat.
    const stream = handle.createReadStream({ autoClose: false, end: MAX_BYTES });
    return { note: await readNote(stream), updatedAt: info.mtime.toISOString() };
  } finally {
    await handle.close();
  }
}

export async function saveCheckpoint(scope, stream) {
  const note = await readNote(stream);
  const path = await checkpointPath(scope, true);
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(note, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
  return path;
}
