/**
 * ★ 图片增强工具层（功能组5-20，AGENTS.md §1.3 第 20 项）。
 *
 * 灯箱（ImageLightbox）与图片标签页（ImagePreview）共用的纯算法 + 薄 IPC 编排：
 * - src 分类（data URI / 本地相对路径 / 远程 URL）与展示地址换算（asset://）
 * - Canvas 重编码压缩（路线裁决：jpg/jpeg→jpeg 原地覆盖；webp→webp 原地覆盖；
 *   png/bmp→webp 另存新档；gif/svg 不压缩；重编码全在前端完成，Rust 只收字节——§2.3 禁 image crate）
 * - `![alt](src)` 的 src 段替换规划（围栏代码块 / 行内反引号内伪语法跳过，防串改）
 * - 本地 ⇄ Base64 互转编排（Base64→本地复用 save_pasted_image，落盘口径与 F19 inlineImageExt 一致）
 *
 * 分层约束：本模块不 import 任何 Vue 组件 / Pinia store / i18n——结果一律用
 * ImageActionOutcome 的稳定 reason 码返回，由组件层映射 toast 文案；
 * 文件选择器也经 ctx.pickImage 回调注入（保持 utils 层无状态依赖）。
 * 注意：Canvas / Image / FileReader 是浏览器原生 API（无 Vue 状态），属本模块职责内。
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { inlineImageExt } from '../convert/htmlPasteToMd';
import { imageToBase64, savePastedImage, writeImageBytes } from '../api/imageApi';
import { joinRelPath } from './pathJoin';

/** 图片压缩 / 互转的目标 MIME：受 Canvas toBlob 支持面限制，只有这两种 */
export type CompressMime = 'image/jpeg' | 'image/webp';

export type ImageSrcKind = 'data' | 'local' | 'remote';

export interface ClassifiedImageSrc {
  kind: ImageSrcKind;
  /** data: data URI 原文；local: 绝对路径（按文档目录拼接后）；remote: URL 原文 */
  value: string;
  /** 小写无点扩展名：local 取自路径；data 取自 data URI 子类型（白名单口径）；取不到为 null */
  ext: string | null;
}

/** 压缩路线（按容器格式统一裁决） */
export type CompressSink = 'overwrite' | 'resave' | 'inline';

export interface CompressRoute {
  supported: boolean;
  mime?: CompressMime;
  sink?: CompressSink;
  reason?: ImageFailReason;
}

/** 互转 / 压缩 / 替换的结果码（组件层据此映射 i18n toast，本层不产出文案） */
export type ImageFailReason =
  | 'remote' // 远程图（http/blob），不敢动磁盘也不敢改写引用
  | 'noDoc' // 未保存文档：落盘 / resave 需要 docPath
  | 'badDataUri' // data URI 子类型不在落盘白名单（如 svg+xml），或解析不出
  | 'badExt' // 本地文件扩展名不在白名单（ico/tiff/无扩展名等）
  | 'notFound' // 正文里找不到 oldSrc 对应的图片语法
  | 'alreadyEmbedded' // 已是 Base64 内嵌，无需再转 Base64
  | 'alreadyLocal' // 已是本地引用，无需再转本地文件
  | 'unsupported-gif' // gif 动图：Canvas 重编码会丢动画，一律不压
  | 'unsupported-svg' // svg 矢量：重编码成位图是劣化，一律不压
  | 'cancelled' // 用户在文件选择器里取消
  | 'failed'; // IPC / Canvas / 解码等执行失败（detail 带原始错误）

export type ImageActionOutcome =
  | {
      ok: true;
      msg: 'compressed' | 'replaced' | 'toBase64' | 'toLocal';
      /** 操作后可直接展示的地址（object URL / asset:// / data URI）；缺省 = 沿用原地址 */
      display?: string;
      /** 操作后正文中新的原始 src（灯箱连续操作以此为新 oldSrc）；缺省 = 引用未变（原地覆盖） */
      src?: string;
    }
  | { ok: false; reason: ImageFailReason; detail?: string };

export interface ImageActionCtx {
  /** 渲染 img 上留存的原始 src（data-raw-src；退化取 src 属性） */
  rawSrc: string;
  /** 当前可直接展示的地址（asset:// 转换后 / data URI 原文） */
  displayUrl: string;
  /** 当前文档绝对路径；未保存文档为 null（落盘类操作据此前置拒绝） */
  docPath: string | null;
  /** 图片所在块的 data-line（1 起；无锚点传 -1）：替换时优先在该行内匹配 */
  line: number;
  /** Canvas 重编码质量档 1~100（AppSettings.imageCompressQuality） */
  quality: number;
  /** 引擎替换回调：把 oldSrc 换成 newSrc，false = 正文未命中 */
  replaceSrc: (oldSrc: string, newSrc: string) => boolean;
  /** 文件选择器回调（组件层注入 useFilePickerStore；返回 null = 用户取消） */
  pickImage: () => Promise<string | null>;
}

/** asset:// 展示地址还原为本地绝对路径（data-raw-src 缺失时的退化路径，Windows 形态为主） */
function decodeAssetUrl(url: string): string | null {
  const prefixes = ['http://asset.localhost/', 'asset://localhost/', 'asset://'];
  for (const p of prefixes) {
    if (url.startsWith(p)) {
      try {
        return decodeURIComponent(url.slice(p.length));
      } catch {
        return url.slice(p.length);
      }
    }
  }
  return null;
}

/** 路径的父目录（双分隔符兼容：`D:\a\b.md` → `D:\a`；`/u/x/a.md` → `/u/x`） */
function dirOf(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i > 0 ? p.slice(0, i) : '';
}

/** 路径末段扩展名（小写无点）；文件名无点 / 以点开头（隐藏文件）时 null */
function extOfPath(p: string): string | null {
  const name = p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return name.slice(dot + 1).toLowerCase();
}

/**
 * 原始 src → 三分类。口径与 mdRendererConfig.toAssetUrl 一致：
 * `^(https?|data|asset|blob):` / `/` / `#` 前缀放行；其余按文档目录拼绝对路径
 * （`./` 前缀与 `#`/`?` 尾缀剥除后才拼，剥完为空按原样返回）。
 */
export function classifyImageSrc(rawSrc: string, docPath: string | null): ClassifiedImageSrc {
  const raw = (rawSrc ?? '').trim();
  if (!raw) return { kind: 'remote', value: raw, ext: null };
  if (/^data:/i.test(raw)) {
    return { kind: 'data', value: raw, ext: inlineImageExt(raw) };
  }
  if (/^(https?|blob):/i.test(raw) || raw.startsWith('#')) {
    return { kind: 'remote', value: raw, ext: null };
  }
  // asset:// 展示地址退化还原（正常路径拿 data-raw-src，不会走到这里）
  if (/^asset:/i.test(raw) || raw.startsWith('http://asset.localhost/')) {
    const abs = decodeAssetUrl(raw);
    if (abs) return { kind: 'local', value: abs, ext: extOfPath(abs) };
    return { kind: 'remote', value: raw, ext: null };
  }
  // Windows 绝对路径（D:\…）与 UNC（\\host\share）同理：不进相对拼接
  if (/^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('\\\\')) {
    return { kind: 'local', value: raw, ext: extOfPath(raw) };
  }
  if (raw.startsWith('/')) {
    // toAssetUrl 对 `/` 前缀原样放行（POSIX 绝对 / 应用根相对，极少见）：按本地绝对形态
    // 处理，后续 IPC 会被白名单拦下报错，不会误伤
    return { kind: 'local', value: raw, ext: extOfPath(raw) };
  }
  const rel = raw.replace(/^\.\//, '').split('#')[0].split('?')[0];
  if (!rel) return { kind: 'remote', value: raw, ext: null };
  const abs = joinRelPath(dirOf(docPath ?? ''), rel);
  return { kind: 'local', value: abs, ext: extOfPath(abs) };
}

/** 分类结果 → 可直接给 <img> 的展示地址（本地经 convertFileSrc 转 asset://，红线 4） */
export function displayUrlOf(c: ClassifiedImageSrc): string {
  if (c.kind === 'local') return convertFileSrc(c.value);
  return c.value;
}

/** 独立图片标签页用：磁盘绝对路径直接分类（不经相对路径拼接与 data-raw-src） */
export function classifyLocalPath(absPath: string): ClassifiedImageSrc {
  return { kind: 'local', value: absPath, ext: extOfPath(absPath) };
}

/**
 * 压缩路线规划（按容器格式统一裁决，不改路径格式口径）：
 * - jpg/jpeg：Canvas image/jpeg（带 quality）→ 本地原地覆盖 / data URI 同 MIME 内联换写
 * - webp：Canvas image/webp → 本地原地覆盖 / data URI 内联换写
 * - png/bmp：有损位图转 webp 才有压缩收益 → 本地另存 ./assets/img-<uuid>.webp + 改引用；
 *   data URI 保持内嵌（格式换 webp）
 * - gif/svg：不支持（动画/矢量重编码即劣化）；远程 / 白名单外扩展名一律拒绝
 */
export function planCompressRoute(c: ClassifiedImageSrc, docPath: string | null): CompressRoute {
  if (c.kind === 'remote') return { supported: false, reason: 'remote' };
  const ext = c.ext;
  if (c.kind === 'data') {
    if (!ext) return { supported: false, reason: 'badDataUri' };
    if (ext === 'jpg' || ext === 'jpeg') return { supported: true, mime: 'image/jpeg', sink: 'inline' };
    if (ext === 'webp') return { supported: true, mime: 'image/webp', sink: 'inline' };
    if (ext === 'png' || ext === 'bmp') return { supported: true, mime: 'image/webp', sink: 'inline' };
    if (ext === 'gif') return { supported: false, reason: 'unsupported-gif' };
    if (ext === 'svg') return { supported: false, reason: 'unsupported-svg' };
    return { supported: false, reason: 'badDataUri' };
  }
  // local
  if (!ext) return { supported: false, reason: 'badExt' };
  if (ext === 'jpg' || ext === 'jpeg') return { supported: true, mime: 'image/jpeg', sink: 'overwrite' };
  if (ext === 'webp') return { supported: true, mime: 'image/webp', sink: 'overwrite' };
  if (ext === 'png' || ext === 'bmp') {
    if (!docPath) return { supported: false, reason: 'noDoc' };
    return { supported: true, mime: 'image/webp', sink: 'resave' };
  }
  if (ext === 'gif') return { supported: false, reason: 'unsupported-gif' };
  if (ext === 'svg') return { supported: false, reason: 'unsupported-svg' };
  return { supported: false, reason: 'badExt' };
}

/**
 * 前端 Canvas 重编码（§2.3：WebView2 原生 createImageBitmap + toBlob，Rust 零 image crate）。
 * 展示地址先经 Image 加载 + decode()，再交 createImageBitmap 上画布导出——
 * 不走 fetch / XHR，避开 asset:// 在 CSP connect-src 下的兼容面问题。
 */
export async function reencodeImage(
  displayUrl: string,
  mime: CompressMime,
  quality: number,
): Promise<Blob> {
  const img = new Image();
  img.decoding = 'async';
  img.src = displayUrl;
  await img.decode();
  const bitmap = await createImageBitmap(img);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d context unavailable');
    // jpeg 无透明通道：底子先铺白，否则透明 png 转出黑底
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(bitmap, 0, 0);
    const q = Math.max(1, Math.min(100, Math.round(quality))) / 100;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, q));
    if (!blob) throw new Error('canvas toBlob returned null');
    return blob;
  } finally {
    bitmap.close();
  }
}

/** Blob → 纯 Base64（无 data: 头）：write_image_bytes / save_pasted_image 的入参口径 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const s = String(fr.result ?? '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    fr.onerror = () => reject(fr.error ?? new Error('FileReader failed'));
    fr.readAsDataURL(blob);
  });
}

export interface ImageSrcReplacePlan {
  /** oldSrc 在全文中的起始偏移（仅 src 段，alt/title 原样保留） */
  from: number;
  to: number;
  /** 替换后的完整新文本（阅读态直接整文上报用） */
  next: string;
}

interface RawImgMatch {
  from: number;
  to: number;
  line: number;
}

/** 收集围栏代码块的 [start, end) 偏移区间（含围栏行自身），扫描伪语法时整段跳过 */
function collectFenceRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const lines = text.split('\n');
  let offset = 0;
  let fenceStart = -1;
  let fenceMark = '';
  for (const line of lines) {
    const lineStart = offset;
    offset += line.length + 1;
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceStart < 0) {
      if (m) {
        fenceStart = lineStart;
        fenceMark = m[1][0].repeat(3);
      }
    } else if (m && m[1][0] === fenceMark[0]) {
      // 闭合围栏：区间含开、闭两行（offset 已含本轮行尾 \n，正好落到下一行行首）
      ranges.push([fenceStart, offset]);
      fenceStart = -1;
      fenceMark = '';
    }
  }
  if (fenceStart >= 0) ranges.push([fenceStart, text.length]);
  return ranges;
}

/**
 * 手写 inline 图片扫描器（不依赖正则、支持 `![a](<s p a c e.png> "标题")` 尖括号形式）：
 * - `![` 起手 → 找未转义 `]`（alt 内不跨行）→ 紧跟 `(` → 括号深度扫描到配对 `)`
 * - src 段 = 尖括号包裹整段，或到首个空白符为止（尾随 "title" 不吃进 src）
 * - 围栏代码块（``` / ~~~）与行内反引号代码段内的伪语法整段跳过（防误改示例代码）
 * - 行号按 `![` 所在行记（1 起）；多行图片跨行语法同样支持
 */
function scanImageMatches(text: string, oldSrc: string, fenceRanges: Array<[number, number]>): RawImgMatch[] {
  const out: RawImgMatch[] = [];
  const n = text.length;
  const inFence = (pos: number): boolean =>
    fenceRanges.some(([s, e]) => pos >= s && pos < e);
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < n) {
      i += 2;
      continue;
    }
    if (ch === '`') {
      // 行内代码段：等长反引号配对整段跳过（找不到配对按普通字符继续）
      let r = 1;
      while (i + r < n && text[i + r] === '`') r++;
      let j = i + r;
      let closed = -1;
      while (j + r <= n) {
        if (text[j] === '`') {
          let r2 = 1;
          while (j + r2 < n && text[j + r2] === '`') r2++;
          if (r2 === r) {
            closed = j + r;
            break;
          }
          j += r2;
        } else if (text[j] === '\n' && text[j + 1] === '\n') {
          break; // 空行终止单行代码段的查找（CommonMark 精神，避免全文误配）
        } else {
          j++;
        }
      }
      if (closed > 0) i = closed;
      else i++;
      continue;
    }
    if (ch === '!' && text[i + 1] === '[' && !inFence(i)) {
      const bang = i;
      let j = i + 2;
      while (j < n && text[j] !== ']' && text[j] !== '\n') {
        if (text[j] === '\\') j++;
        j++;
      }
      if (j < n && text[j] === ']' && text[j + 1] === '(') {
        let k = j + 2;
        let depth = 1;
        while (k < n && depth > 0) {
          if (text[k] === '\\') {
            k += 2;
            continue;
          }
          if (text[k] === '(') depth++;
          else if (text[k] === ')') {
            depth--;
            if (depth === 0) break;
          }
          k++;
        }
        if (depth === 0) {
          const inner = text.slice(j + 2, k);
          const trimmed = inner.trim();
          let src: string | null = null;
          let srcLen = 0;
          if (trimmed.startsWith('<')) {
            const close = inner.indexOf('>');
            if (close > 0) {
              src = inner.slice(inner.indexOf('<') + 1, close);
              srcLen = close + 1 - inner.indexOf('<');
            }
          } else {
            // 无尖括号：src 到首个空白符截断（尾随 "title" 不吃进 src）
            const ws = /\s/.exec(trimmed);
            const cut = ws ? trimmed.indexOf(ws[0]) : trimmed.length;
            src = trimmed.slice(0, cut);
            srcLen = src.length;
          }
          if (src !== null && src.length > 0 && src === oldSrc) {
            // src 段在 inner 中的真实偏移（考虑前导空白），保证 from/to 精准落在 src 上
            const at = inner.indexOf(src);
            const from = j + 2 + at;
            const to = from + srcLen;
            let line = 1;
            for (let p = 0; p < bang; p++) if (text[p] === '\n') line++;
            out.push({ from, to, line });
          }
          i = k + 1;
          continue;
        }
      }
      i = bang + 1;
      continue;
    }
    i++;
  }
  return out;
}

/**
 * 规划一次 src 替换（引擎 replaceImageSrc 的核心，纯函数双态共用）：
 * lineNo（1 起）有效时先只找该行的匹配（多图同文档防串改），该行未命中或
 * lineNo 无效（-1）再全文找；找不到返回 null（调用方 false 上报）。
 */
export function planImageSrcReplace(
  text: string,
  lineNo: number,
  oldSrc: string,
  newSrc: string,
): ImageSrcReplacePlan | null {
  if (!oldSrc || text.indexOf(oldSrc) < 0) return null;
  const matches = scanImageMatches(text, oldSrc, collectFenceRanges(text));
  if (matches.length === 0) return null;
  const onLine =
    Number.isInteger(lineNo) && lineNo >= 1 ? matches.filter((m) => m.line === lineNo) : [];
  const pick = onLine.length > 0 ? onLine[0] : matches[0];
  const next =
    text.slice(0, pick.from) + newSrc + text.slice(pick.to);
  return { from: pick.from, to: pick.to, next };
}

/** 压缩图片（四分支路由见 planCompressRoute） */
export async function compressImageAction(ctx: ImageActionCtx): Promise<ImageActionOutcome> {
  const c = classifyImageSrc(ctx.rawSrc, ctx.docPath);
  const route = planCompressRoute(c, ctx.docPath);
  if (!route.supported || !route.mime || !route.sink) {
    return { ok: false, reason: route.reason ?? 'failed' };
  }
  let blob: Blob;
  try {
    blob = await reencodeImage(ctx.displayUrl, route.mime, ctx.quality);
  } catch (e) {
    return { ok: false, reason: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
  try {
    if (route.sink === 'overwrite') {
      // 原地覆盖：路径不变、正文引用零改动；预览用 object URL 立即换新（asset:// 有缓存）
      const b64 = await blobToBase64(blob);
      await writeImageBytes(c.value, b64);
      return { ok: true, msg: 'compressed', display: URL.createObjectURL(blob) };
    }
    if (route.sink === 'resave') {
      // png/bmp → webp：换格式必须换档名，另存 ./assets/img-<uuid>.webp 后改写正文引用
      const b64 = await blobToBase64(blob);
      const saved = await savePastedImage(ctx.docPath ?? '', b64, 'webp');
      if (!ctx.replaceSrc(ctx.rawSrc, saved.relPath)) {
        return { ok: false, reason: 'notFound' };
      }
      return { ok: true, msg: 'compressed', display: URL.createObjectURL(blob), src: saved.relPath };
    }
    // inline：Base64 内嵌图保持内嵌，仅把 data URI 换成压缩后的（png/bmp 换 webp 容器）
    const b64 = await blobToBase64(blob);
    const dataUri = `data:${route.mime};base64,${b64}`;
    if (!ctx.replaceSrc(ctx.rawSrc, dataUri)) {
      return { ok: false, reason: 'notFound' };
    }
    return { ok: true, msg: 'compressed', display: dataUri, src: dataUri };
  } catch (e) {
    return { ok: false, reason: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}

/** 替换图片：选新图 → 读字节 → 经 save_pasted_image 落盘 ./assets/ → 正文改引用 */
export async function replaceImageAction(ctx: ImageActionCtx): Promise<ImageActionOutcome> {
  if (!ctx.docPath) return { ok: false, reason: 'noDoc' };
  let picked: string | null;
  try {
    picked = await ctx.pickImage();
  } catch (e) {
    return { ok: false, reason: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
  if (!picked) return { ok: false, reason: 'cancelled' };
  const ext = extOfPath(picked);
  const PICK_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'];
  if (!ext || !PICK_EXTS.includes(ext)) return { ok: false, reason: 'badExt' };
  try {
    const dataUri = await imageToBase64(picked);
    const b64 = dataUri.slice(dataUri.indexOf(',') + 1);
    const saved = await savePastedImage(ctx.docPath, b64, ext);
    if (!ctx.replaceSrc(ctx.rawSrc, saved.relPath)) {
      return { ok: false, reason: 'notFound' };
    }
    return { ok: true, msg: 'replaced', display: convertFileSrc(saved.absPath), src: saved.relPath };
  } catch (e) {
    return { ok: false, reason: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}

/** 本地 → Base64 内嵌：读字节成 data URI 后正文引用原地换写 */
export async function localToBase64Action(ctx: ImageActionCtx): Promise<ImageActionOutcome> {
  const c = classifyImageSrc(ctx.rawSrc, ctx.docPath);
  if (c.kind === 'remote') return { ok: false, reason: 'remote' };
  if (c.kind === 'data') return { ok: false, reason: 'alreadyEmbedded' };
  try {
    const dataUri = await imageToBase64(c.value);
    if (!ctx.replaceSrc(ctx.rawSrc, dataUri)) {
      return { ok: false, reason: 'notFound' };
    }
    return { ok: true, msg: 'toBase64', display: dataUri, src: dataUri };
  } catch (e) {
    return { ok: false, reason: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Base64 内嵌 → 本地文件：复用 save_pasted_image 落盘（与 F19 粘贴同一条写路径，§1.2） */
export async function base64ToLocalAction(ctx: ImageActionCtx): Promise<ImageActionOutcome> {
  const c = classifyImageSrc(ctx.rawSrc, ctx.docPath);
  if (c.kind === 'remote') return { ok: false, reason: 'remote' };
  if (c.kind === 'local') return { ok: false, reason: 'alreadyLocal' };
  if (!c.ext) return { ok: false, reason: 'badDataUri' };
  if (!ctx.docPath) return { ok: false, reason: 'noDoc' };
  try {
    const b64 = c.value.slice(c.value.indexOf(',') + 1);
    const saved = await savePastedImage(ctx.docPath, b64, c.ext);
    if (!ctx.replaceSrc(ctx.rawSrc, saved.relPath)) {
      return { ok: false, reason: 'notFound' };
    }
    return { ok: true, msg: 'toLocal', display: convertFileSrc(saved.absPath), src: saved.relPath };
  } catch (e) {
    return { ok: false, reason: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}
