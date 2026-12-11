/** 将已构建的 Windows 程序与匹配架构的 WebView2Loader 组装到现有便携目录。 */
import { copyFile, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

if (process.platform !== 'win32' || process.argv.length !== 4) {
  throw new Error('用法：node scripts/prepare-portable.mjs <fastmd.exe> <WebView2Loader.dll>');
}
const [sourceExe, sourceDll] = process.argv.slice(2).map((p) => resolve(p));
const portableDir = resolve(process.env.FASTMD_PORTABLE_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '../../portable'));
const stagedExe = join(portableDir, `FastMD.staged-${process.pid}.exe`);
const stagedDll = join(portableDir, `WebView2Loader.staged-${process.pid}.dll`);
const backupDll = join(portableDir, `WebView2Loader.backup-${process.pid}.dll`);
const targetDll = join(portableDir, 'WebView2Loader.dll');

async function machine(path) {
  const file = await open(path, 'r');
  try {
    const header = Buffer.alloc(64);
    if ((await file.read(header, 0, 64, 0)).bytesRead !== 64 || header.toString('ascii', 0, 2) !== 'MZ') throw new Error(`不是有效的 Windows 程序：${path}`);
    const pe = Buffer.alloc(6);
    if ((await file.read(pe, 0, 6, header.readUInt32LE(60))).bytesRead !== 6 || pe.readUInt32LE(0) !== 0x4550) throw new Error(`无效的 PE 文件：${path}`);
    return pe.readUInt16LE(4);
  } finally { await file.close(); }
}

if (await machine(sourceExe) !== await machine(sourceDll)) throw new Error('程序与 WebView2Loader.dll 的架构不一致');
await mkdir(portableDir, { recursive: true });
await mkdir(join(portableDir, 'fastmd-data'), { recursive: true });
try {
  await copyFile(sourceExe, stagedExe);
  await copyFile(sourceDll, stagedDll);
  const child = spawn('icacls.exe', [stagedExe, '/setintegritylevel', 'M'], { stdio: 'inherit' });
  const result = await new Promise((done, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => done(code));
  });
  if (result !== 0) throw new Error('无法设置程序文件的普通完整性，请检查目标目录权限');
  let oldDll = null;
  try { oldDll = await readFile(targetDll); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const dllChanged = !oldDll || !oldDll.equals(await readFile(stagedDll));
  if (dllChanged && oldDll) await copyFile(targetDll, backupDll);
  if (dllChanged) await rename(stagedDll, targetDll);
  try {
    await rename(stagedExe, join(portableDir, 'FastMD.exe'));
  } catch (err) {
    if (dllChanged) {
      if (oldDll) await rename(backupDll, targetDll);
      else await rm(targetDll, { force: true });
    }
    throw err;
  }
  await rm(backupDll, { force: true });
  console.log(`便携包已更新：${portableDir}`);
} finally {
  await rm(stagedExe, { force: true });
  await rm(stagedDll, { force: true });
}
