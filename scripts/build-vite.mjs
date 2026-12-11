/** Windows 低完整性工作区中，esbuild 无法删除 Node 在系统临时目录创建的文件。
 * 将同版本二进制临时复制到系统临时目录，使两进程使用一致的完整性级别。 */
import { copyFile, mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
const env = { ...process.env };
let directory;
let temporaryBinary;
try {
  if (process.platform === 'win32' && !env.ESBUILD_BINARY_PATH) {
    const packagePath = require.resolve(`@esbuild/win32-${process.arch}/package.json`);
    directory = await mkdtemp(join(tmpdir(), 'fastmd-esbuild-'));
    temporaryBinary = join(directory, 'esbuild.exe');
    await copyFile(join(dirname(packagePath), 'esbuild.exe'), temporaryBinary);
    env.ESBUILD_BINARY_PATH = temporaryBinary;
  }
  const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
  const child = spawn(process.execPath, [vite, 'build'], { env, stdio: 'inherit' });
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
  process.exitCode = status;
} finally {
  if (temporaryBinary) await rm(temporaryBinary, { force: true });
  if (directory) await rmdir(directory);
}
