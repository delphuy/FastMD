/** 图床配置兼容与签名：网络请求由 Rust 执行，旧版配置字段原样保留。 */
import { call } from '../api/ipc';

export type ImageHostKind = 'gitee' | 'github' | 'oss';
export interface ImageHostProvider {
  username: string; repo: string; branch: string; token: string; path: string;
  region: string; bucket: string; accessKeyId: string; accessKeySecret: string; cdnHost: string; useCdn: boolean;
}
export interface ImageHostConfig extends ImageHostProvider {
  kind: ImageHostKind;
  uploadMode: 'local' | 'host';
  providers: Partial<Record<ImageHostKind, ImageHostProvider>>;
  [key: string]: unknown;
}
const blank = (): ImageHostProvider => ({ username: '', repo: '', branch: 'main', token: '', path: '', region: '', bucket: '', accessKeyId: '', accessKeySecret: '', cdnHost: '', useCdn: false });
const fields = Object.keys(blank()) as Array<keyof ImageHostProvider>;
function hostKind(value: unknown): ImageHostKind | null {
  if (value === 'aliyun' || value === 'oss') return 'oss';
  return value === 'github' || value === 'gitee' ? value : null;
}
function provider(value: unknown): ImageHostProvider {
  const src = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const result = blank();
  for (const key of fields) {
    if (key === 'useCdn') result.useCdn = src.useCdn === true;
    else if (typeof src[key] === 'string') result[key] = src[key] as string;
  }
  return result;
}
export function normalizeImageHost(value: unknown): ImageHostConfig {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const kind: ImageHostKind = hostKind(raw.kind) ?? 'gitee';
  const saved = raw.providers && typeof raw.providers === 'object' ? raw.providers as Record<string, unknown> : {};
  const current = provider(saved[kind] ?? raw);
  const providers: Partial<Record<ImageHostKind, ImageHostProvider>> = {};
  for (const key of ['gitee', 'github', 'oss'] as const) if (saved[key]) providers[key] = provider(saved[key]);
  if (kind !== 'oss' && !providers.oss && ['region', 'bucket', 'accessKeyId', 'accessKeySecret'].some(key => typeof raw[key] === 'string' && !!(raw[key] as string).trim())) {
    const legacyOss = blank();
    for (const key of ['region', 'bucket', 'accessKeyId', 'accessKeySecret', 'cdnHost', 'path'] as const) {
      if (typeof raw[key] === 'string') legacyOss[key] = raw[key] as string;
    }
    providers.oss = legacyOss;
  }
  providers[kind] = current;
  return { ...raw, ...current, kind, uploadMode: raw.uploadMode === 'host' || (raw.uploadMode == null && !!raw.kind) ? 'host' : 'local', providers };
}
export function switchImageHost(config: ImageHostConfig, kind: ImageHostKind): ImageHostConfig {
  const providers = { ...config.providers, [config.kind]: provider(config) };
  const next = provider(providers[kind]);
  return { ...config, ...next, kind, providers };
}
export function updateImageHost(config: ImageHostConfig, patch: Partial<ImageHostProvider>): ImageHostConfig {
  const next = { ...config, ...patch };
  return { ...next, providers: { ...next.providers, [next.kind]: provider(next) } };
}

/** 旧版只有当前服务商的一组平面字段；导入时不能擦掉当前已有的其他服务商。 */
export function mergeImportedImageHost(current: unknown, incoming: unknown): ImageHostConfig {
  const original = normalizeImageHost(current);
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return original;
  const raw = incoming as Record<string, unknown>;
  const snapshots: Partial<Record<ImageHostKind, ImageHostProvider>> = { ...original.providers };
  if (current && typeof current === 'object') snapshots[original.kind] = provider(current);
  const merge = (kind: ImageHostKind, value: unknown, allowed: readonly (keyof ImageHostProvider)[] = fields) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const src = value as Record<string, unknown>;
    const result = provider(snapshots[kind]);
    let changed = false;
    for (const key of allowed) {
      if (key === 'useCdn') {
        if (typeof src[key] === 'boolean') { result.useCdn = src[key]; changed = true; }
      } else if (typeof src[key] === 'string' && (src[key] as string).trim()) {
        result[key] = src[key] as string;
        changed = true;
      }
    }
    if (changed) snapshots[kind] = result;
  };
  const importedKind = hostKind(raw.kind);
  const active = importedKind ?? original.kind;
  if (importedKind) merge(importedKind, raw);
  // 旧版可能在非 OSS 模式仍保留平面的 OSS 字段；空值绝不覆盖已保存的信息。
  if (importedKind !== 'oss' && ['region', 'bucket', 'accessKeyId', 'accessKeySecret'].some(key => typeof raw[key] === 'string' && !!(raw[key] as string).trim())) {
    merge('oss', raw, ['region', 'bucket', 'accessKeyId', 'accessKeySecret', 'cdnHost']);
  }
  if (raw.providers && typeof raw.providers === 'object' && !Array.isArray(raw.providers)) {
    const saved = raw.providers as Record<string, unknown>;
    for (const kind of ['gitee', 'github', 'oss'] as const) merge(kind, saved[kind]);
  }
  return { ...original, ...raw, ...provider(snapshots[active]), kind: active, providers: snapshots,
    uploadMode: raw.uploadMode === 'local' ? 'local' : 'host' };
}

/** 只报告来源中真实存在的配置，不能凭一套共享字段推断多个仓库图床。 */
export function importedImageHostKinds(value: unknown): ImageHostKind[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const raw = value as Record<string, unknown>;
  const found = new Set<ImageHostKind>();
  const has = (v: unknown, keys: string[]) => !!v && typeof v === 'object' && keys.some(k => typeof (v as Record<string, unknown>)[k] === 'string' && !!((v as Record<string, unknown>)[k] as string).trim());
  const repoKeys = ['username', 'repo', 'token'];
  const ossKeys = ['region', 'bucket', 'accessKeyId', 'accessKeySecret'];
  const kind = hostKind(raw.kind);
  if ((kind === 'gitee' || kind === 'github') && has(raw, repoKeys)) found.add(kind);
  if (has(raw, ossKeys)) found.add('oss');
  if (raw.providers && typeof raw.providers === 'object' && !Array.isArray(raw.providers)) {
    const saved = raw.providers as Record<string, unknown>;
    for (const item of ['gitee', 'github', 'oss'] as const) if (has(saved[item], item === 'oss' ? ossKeys : repoKeys)) found.add(item);
  }
  return [...found];
}
export const importInstalledImageHost = () => call<Record<string, unknown> | null>('import_installed_image_host');

export class ImageHostValidationError extends Error {
  constructor(readonly code: 'INVALID_CDN_URL' | 'INVALID_STORAGE_PATH' = 'INVALID_CDN_URL') {
    super(code);
    this.name = 'ImageHostValidationError';
  }
}

/** OSS 控制台的 oss://桶名/目录 与普通目录前缀都可作为存储目录。 */
export function normalizeStoragePath(config: ImageHostConfig): string {
  let path = config.path.trim();
  if (config.kind === 'oss' && /^oss:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      if (url.hostname.toLowerCase() !== config.bucket.trim().toLowerCase() || url.username || url.password || url.port || url.search || url.hash) throw new Error();
      path = decodeURIComponent(url.pathname);
    } catch {
      throw new ImageHostValidationError('INVALID_STORAGE_PATH');
    }
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) {
    throw new ImageHostValidationError('INVALID_STORAGE_PATH');
  }
  path = path.replace(/^\/+|\/+$/g, '');
  if (path && path.split('/').some(part => !part || part === '.' || part === '..' || /[\\\u0000-\u001f\u007f]/.test(part))) {
    throw new ImageHostValidationError('INVALID_STORAGE_PATH');
  }
  return path;
}

/** 自定义访问域名允许省略协议，统一使用 HTTPS；拒绝凭据、查询参数和片段。 */
export function normalizeCdnHost(value: string): string {
  const raw = value.trim();
  if (!raw) return '';
  const candidate = raw.startsWith('//') ? `https:${raw}` : /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) throw new ImageHostValidationError();
    return url.toString().replace(/\/$/, '');
  } catch {
    throw new ImageHostValidationError();
  }
}

const encoder = new TextEncoder();
const hex = (value: ArrayBuffer) => Array.from(new Uint8Array(value), b => b.toString(16).padStart(2, '0')).join('');
async function hmac(key: ArrayBuffer | Uint8Array, value: string): Promise<ArrayBuffer> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', imported, encoder.encode(value));
}
const encodePath = (value: string) => value.split('/').map(p => encodeURIComponent(p).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
export async function ossSignCanonical(secret: string, region: string, timestamp: string, canonical: string): Promise<string> {
  const date = timestamp.slice(0, 8);
  const scope = `${date}/${region}/oss/aliyun_v4_request`;
  const digest = hex(await crypto.subtle.digest('SHA-256', encoder.encode(canonical)));
  const signText = `OSS4-HMAC-SHA256\n${timestamp}\n${scope}\n${digest}`;
  let key = await hmac(encoder.encode(`aliyun_v4${secret}`), date);
  key = await hmac(key, region); key = await hmac(key, 'oss'); key = await hmac(key, 'aliyun_v4_request');
  return hex(await hmac(key, signText));
}
export async function signOss(config: ImageHostProvider, path: string, contentType: string, test: boolean, now = new Date()): Promise<{ authorization: string; timestamp: string }> {
  const region = config.region.trim().replace(/^oss-/, '');
  const bucket = config.bucket.trim();
  if (!/^[a-z0-9-]+$/.test(region) || !/^[a-z0-9-]+$/.test(bucket) || !config.accessKeyId || !config.accessKeySecret) throw new Error('INVALID_OSS_CONFIG');
  const timestamp = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = timestamp.slice(0, 8);
  const scope = `${date}/${region}/oss/aliyun_v4_request`;
  const canonicalHeaders = `${test ? '' : `content-type:${contentType}\n`}x-oss-content-sha256:UNSIGNED-PAYLOAD\nx-oss-date:${timestamp}\n`;
  const canonical = `${test ? 'GET' : 'PUT'}\n/${bucket}/${test ? '' : encodePath(path)}\n\n${canonicalHeaders}\n\nUNSIGNED-PAYLOAD`;
  const signature = await ossSignCanonical(config.accessKeySecret, region, timestamp, canonical);
  return { timestamp, authorization: `OSS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope},Signature=${signature}` };
}
async function send(config: ImageHostConfig, path: string, contentType: string, data: string | null, test: boolean): Promise<string> {
  const signed = config.kind === 'oss' ? await signOss(config, path, contentType, test) : { authorization: '', timestamp: '' };
  return call<string>('image_host_request', { request: {
    provider: config.kind, owner: config.username.trim(), repo: config.repo.trim(), branch: config.branch.trim(),
    token: config.token.trim(), path, region: config.region.trim().replace(/^oss-/, ''), bucket: config.bucket.trim(),
    ...signed, contentType, data, test,
  } });
}
export async function testImageHost(config: ImageHostConfig): Promise<void> {
  if (config.kind === 'oss') normalizeCdnHost(config.cdnHost);
  normalizeStoragePath(config);
  await send(config, '', '', null, true);
}
export async function uploadImageHost(config: ImageHostConfig, file: File, data: string): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
  if (!/^[a-z0-9]{1,8}$/.test(ext)) throw new Error('INVALID_IMAGE_EXTENSION');
  const prefix = normalizeStoragePath(config);
  const path = [prefix, `${crypto.randomUUID()}.${ext}`].filter(Boolean).join('/');
  const type = file.type.startsWith('image/') ? file.type : 'application/octet-stream';
  const cdn = config.kind === 'oss' ? normalizeCdnHost(config.cdnHost) : '';
  const url = await send(config, path, type, data, false);
  if (config.kind === 'github' && config.useCdn) return `https://cdn.jsdelivr.net/gh/${encodeURIComponent(config.username)}/${encodeURIComponent(config.repo)}@${encodeURIComponent(config.branch)}/${encodePath(path)}`;
  if (cdn) return `${cdn}/${encodePath(path)}`;
  return url;
}
