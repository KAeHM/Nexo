import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

assert.equal(process.platform, 'darwin', 'Compile o aplicativo macOS em um Mac.');
const root = fileURLToPath(new URL('../', import.meta.url));
const destination = path.join(root, 'dist');
const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'nexo-package-'));
try {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  for (const file of await fs.readdir(root)) {
    if (file.endsWith('.cjs') || file === 'package.json' || file === 'ui' || file === 'README.md') {
      await fs.cp(path.join(root, file), path.join(stage, file), { recursive: true });
    }
  }
  const result = await packager({
    dir: stage,
    out: destination,
    name: 'Nexo',
    appBundleId: 'io.github.kaehm.nexo',
    platform: 'darwin',
    arch: process.arch,
    electronVersion: pkg.devDependencies.electron,
    prune: false,
    asar: false,
    overwrite: true,
  });
  console.log(result.join('\n'));
} finally {
  await fs.rm(stage, { recursive: true, force: true });
}
