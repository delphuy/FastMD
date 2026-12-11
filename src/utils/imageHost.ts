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
  const kind: ImageHostKind = raw.kind === 'github' || raw.kind === 'oss' ? raw.kind : 'gitee';
  const saved = raw.providers && typeof raw.providers === 'object' ? raw.providers as Record<string, unknown> : {};
  const current = provider(saved[kind] ?? raw);
  const providers: Partial<Record<ImageHostKind, ImageHostProvider>> = {};
  for (const key of ['gitee', 'github', 'oss'] as const) if (saved[key]) providers[key] = provider(saved[key]);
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
export const importInstalledImageHost = () => call<Record<string, unknown> | null>('import_installed_image_host');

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
export async function testImageHost(config: ImageHostConfig): Promise<void> { await send(config, '', '', null, true); }
export async function uploadImageHost(config: ImageHostConfig, file: File, data: string): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
  if (!/^[a-z0-9]{1,8}$/.test(ext)) throw new Error('INVALID_IMAGE_EXTENSION');
  const prefix = config.path.trim().replace(/^\/+|\/+$/g, '');
  const path = [prefix, `${crypto.randomUUID()}.${ext}`].filter(Boolean).join('/');
  const type = file.type.startsWith('image/') ? file.type : 'application/octet-stream';
  let cdn = '';
  if (config.kind === 'oss' && config.cdnHost.trim()) {
    const host = new URL(config.cdnHost.trim());
    if (host.protocol !== 'https:' || host.username || host.password || host.search || host.hash) throw new Error('INVALID_CDN_URL');
    cdn = host.toString().replace(/\/$/, '');
  }
  const url = await send(config, path, type, data, false);
  if (config.kind === 'github' && config.useCdn) return `https://cdn.jsdelivr.net/gh/${encodeURIComponent(config.username)}/${encodeURIComponent(config.repo)}@${encodeURIComponent(config.branch)}/${encodePath(path)}`;
  if (cdn) return `${cdn}/${encodePath(path)}`;
  return url;
}
