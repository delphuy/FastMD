/**
 * EPUB 载荷构建（功能组4-16）：纯转换层，不做 IPC。
 * 输入导出快照 HTML（md：getExportPreviewHtml / mh：getDisplayHtml），
 * 输出可直接喂 export_epub 的 EpubPayload——前端负责切章与图片收集，
 * Rust 只生成目录文件并打包（分界线见 AGENTS.md §2.3）。
 *
 * 切章/命名/去重零 IO（同步纯函数，可单测）；图片 IO 统一收口在
 * collectImages 的 loadDocxAsset。任何碎片修不成合法 XHTML 时降级为
 * 纯文本包裹并计数，绝不整书失败。
 */

import type { EpubChapter, EpubImage, EpubPayload } from '../api/types';
import { loadDocxAsset, type DocxAssetType } from './docxAssets';

export interface EpubBuildOptions {
  /** 书名（OPF dc:title） */
  title: string;
  /** 作者（OPF dc:creator），空串表示不署名 */
  author: string;
  /** 1 = 仅按 h1 切章；2 = h1|h2 都算章首 */
  splitLevel: 1 | 2;
}

export interface EpubBuildResult {
  payload: EpubPayload;
  /** 拉取失败、保留原 src 的图片数（外链被墙 / 相对路径无基准等） */
  imageFailed: number;
  /** 无法修成合法 XHTML、降级为纯文本包裹的章节数 */
  degraded: number;
}

const XHTML_NS = 'http://www.w3.org/1999/xhtml';

/** 资产类型 → 图片文件扩展名（img{NNNN}.{ext}） */
const EXT_OF: Record<DocxAssetType, string> = {
  png: 'png',
  jpg: 'jpg',
  gif: 'gif',
  bmp: 'bmp',
  svg: 'svg',
};

/** 资产类型 → media type（与 docxAssets.bytesToDataUri 同口径） */
const MIME_OF: Record<DocxAssetType, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

/** XML 文本/属性转义（降级包裹与骨架标题用） */
function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/** XHTML 章节骨架：XML 声明 + XHTML 命名空间 + epub 前缀（nav/Rust 端约定） */
function chapterSkeleton(title: string): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n` +
    `<html xmlns="${XHTML_NS}" xmlns:epub="http://www.idpf.org/2007/ops">\n` +
    `<head>\n  <title>${escapeXml(title)}</title>\n  <meta charset="utf-8"/>\n</head>\n<body>\n`
  );
}

const CHAPTER_TAIL = '</body>\n</html>\n';

/** 良构校验：按 XHTML 解析，不出现 parsererror 即通过 */
function isWellFormedXhtml(xhtml: string): boolean {
  try {
    const parsed = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
    return !parsed.querySelector('parsererror');
  } catch {
    return false;
  }
}

/** 节点组 → XHTML 片段（XMLSerializer 走 DOM 序列化，不碰正则） */
function serializeNodes(nodes: Node[]): string | null {
  const serializer = new XMLSerializer();
  const parts: string[] = [];
  for (const node of nodes) {
    try {
      parts.push(serializer.serializeToString(node));
    } catch {
      return null;
    }
  }
  return parts.join('\n');
}

interface ChapterGroup {
  nodes: Node[];
  title: string;
}

/** 该元素是不是本级别下的章首标题（text/html 解析 → 标签名大写） */
function isChapterHeading(el: Element, level: 1 | 2): boolean {
  const tag = el.tagName;
  return tag === 'H1' || (level >= 2 && tag === 'H2');
}

/**
 * 切章（同步纯函数）：按 body 直接子节点中 h1 / h1|h2 的出现顺序分组。
 * 首个标题之前的前言并入第一章；全文无切分点（无标题 / splitLevel=1 但
 * 只有 h2）→ 整文单章。
 */
function splitChapters(body: HTMLElement, level: 1 | 2): ChapterGroup[] {
  const groups: ChapterGroup[] = [];
  const preamble: Node[] = [];
  for (const node of Array.from(body.childNodes)) {
    if (node instanceof Element && isChapterHeading(node, level)) {
      groups.push({ nodes: [node], title: (node.textContent ?? '').trim() });
    } else if (groups.length > 0) {
      groups[groups.length - 1].nodes.push(node);
    } else {
      preamble.push(node);
    }
  }
  if (groups.length === 0) {
    return [{ nodes: preamble, title: '' }];
  }
  if (preamble.length > 0) {
    groups[0].nodes = [...preamble, ...groups[0].nodes];
  }
  return groups;
}

/**
 * 单章成文：正常路径 = DOM 序列化 + 骨架 + 良构校验；
 * 校验不过（含序列化抛错）→ 降级为 <pre> 纯文本包裹再校验。
 * 返回 null 仅在防御性不可达分支（escapeXml 保证降级必良构）。
 */
function buildChapterXhtml(nodes: Node[], title: string): { xhtml: string; degraded: boolean } | null {
  const head = chapterSkeleton(title);
  const inner = serializeNodes(nodes);
  if (inner !== null) {
    const xhtml = head + inner + CHAPTER_TAIL;
    if (isWellFormedXhtml(xhtml)) return { xhtml, degraded: false };
  }
  const text = nodes.map((n) => n.textContent ?? '').join('\n');
  const wrapped = head + `<pre>${escapeXml(text) || ' '}</pre>` + CHAPTER_TAIL;
  if (isWellFormedXhtml(wrapped)) return { xhtml: wrapped, degraded: true };
  return null;
}

interface ImageRecord {
  name: string;
  mediaType: string;
  bytes: Uint8Array;
}

/** 图片收集（本模块唯一 IO 点）：改写 src 为 images/ 相对名，失败保留原 src 并计数 */
async function collectImages(
  body: HTMLElement,
  baseDir?: string,
): Promise<{ records: ImageRecord[]; failed: number }> {
  const records: ImageRecord[] = [];
  const bySrc = new Map<string, ImageRecord>();
  let failed = 0;
  for (const img of Array.from(body.querySelectorAll('img[src]'))) {
    const src = img.getAttribute('src') ?? '';
    if (!src) continue;
    const known = bySrc.get(src);
    if (known) {
      img.setAttribute('src', `images/${known.name}`);
      continue;
    }
    // asset:// / data: / http(s) / 相对路径统一入口；失败 = null（含被墙的外链）
    const asset = await loadDocxAsset(src, baseDir);
    if (!asset) {
      failed += 1;
      continue;
    }
    const record: ImageRecord = {
      name: `img${String(records.length + 1).padStart(4, '0')}.${EXT_OF[asset.type]}`,
      mediaType: MIME_OF[asset.type],
      bytes: asset.data,
    };
    records.push(record);
    bySrc.set(src, record);
    img.setAttribute('src', `images/${record.name}`);
  }
  return { records, failed };
}

/** 字节 → base64（与 docxAssets.bytesToDataUri 同款分块，避免大数组 spread 栈溢出） */
function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * 构建完整 EPUB 导出载荷。空快照产出单空章（书即空书），
 * 保证 Rust 侧 chapters 非空校验永不误伤正常流程。
 */
export async function buildEpubPayload(
  html: string,
  baseDir: string | undefined,
  options: EpubBuildOptions,
): Promise<EpubBuildResult> {
  const doc = new DOMParser().parseFromString(html ?? '', 'text/html');
  const body = doc.body;

  const { records, failed: imageFailed } = await collectImages(body, baseDir);
  const groups = splitChapters(body, options.splitLevel);

  const chapters: EpubChapter[] = [];
  let degraded = 0;
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    const file = `chap${String(i + 1).padStart(2, '0')}.xhtml`;
    // 章无标题（前言并入 / 无标题单章）时 <title> 退书名，Rust nav/ncx 按此取标签
    const title = group.title || options.title;
    const built = buildChapterXhtml(group.nodes, title);
    if (!built) {
      // 防御分支：再给一次最小空章，绝不丢章
      degraded += 1;
      chapters.push({ file, xhtml: chapterSkeleton(title) + CHAPTER_TAIL });
      continue;
    }
    if (built.degraded) degraded += 1;
    chapters.push({ file, xhtml: built.xhtml });
  }

  const images: EpubImage[] = records.map((r) => ({
    name: r.name,
    mediaType: r.mediaType,
    dataBase64: bytesToBase64(r.bytes),
  }));

  const payload: EpubPayload = {
    title: options.title,
    author: options.author,
    language: 'zh-CN',
    chapters,
    images,
  };
  return { payload, imageFailed, degraded };
}
