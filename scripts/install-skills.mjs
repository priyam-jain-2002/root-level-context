import { lstat, mkdir, readlink, symlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../skills/root-level-context', import.meta.url));
const destinations = {
  codex: join(homedir(), '.agents', 'skills'),
  claude: join(homedir(), '.claude', 'skills'),
};
const selections = process.argv.slice(2);

if (selections.length === 0 || selections.some((name) => !Object.hasOwn(destinations, name))) {
  console.error('Usage: npm run install-skills -- codex|claude [codex|claude]');
  process.exit(1);
}

for (const name of new Set(selections)) {
  const destination = join(destinations[name], basename(source));
  try {
    await mkdir(dirname(destination), { recursive: true });
    await symlink(source, destination, 'dir');
    console.log(`Installed ${destination}`);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const stat = await lstat(destination);
    const target = stat.isSymbolicLink() && await readlink(destination);
    if (target && resolve(dirname(destination), target) === source) {
      console.log(`Already installed at ${destination}`);
    } else {
      console.error(`Existing skill at ${destination}. Remove or move it before installing this copy.`);
      process.exitCode = 1;
    }
  }
}
