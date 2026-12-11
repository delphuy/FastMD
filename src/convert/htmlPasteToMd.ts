/**
 * ★ 富文本粘贴转 Markdown（功能组5-19，AGENTS.md §1.3 第 19 项 / 坑 6）。
 *
 * 只消费剪贴板 text/html。管线：DOMParser 预清洗（剥 Word 条件注释等全部注释节点，
 * 以及 style/script/meta/link/title 等无语义标签——DOMPurify 的 KEEP_CONTENT 会把
 * <style> 的 CSS 文本泄漏为正文，必须在消毒前连标签带内容摘除，§2.3 Word Mso* 清理）
 * → DOMPurify 消毒 → turndown（挂 GFM 表格 / 删除线 / 任务列表三插件）输出整洁 Markdown。
 *
 * D4 红线：turndown / turndown-plugin-gfm / dompurify 均在首次调用时动态 import，
 * 不得拖入首屏主 chunk。三个包已在 package.json 中，零新增依赖（§2.3）。
 *
 * 内联 data:image/... 图片的落盘改写独立在 persistPasteImages()：引擎先落盘改写、
 * 再调 clipboardHtmlToMarkdown 转换（落盘要 docPath + savePastedImage 的 IPC，
 * 转换本体不碰 IPC）。转换结果为空 / 任何异常都交引擎兜底纯文本粘贴——
 * 粘贴链路永不能断。
 */
import type TurndownService from 'turndown';
import { savePastedImage } from '../api/imageApi';

/** 图片落盘扩展名白名单：与 docxToMd.ts 的 Word 导入口径完全一致；
 *  白名单外子类型（如 data:image/svg+xml 的 "svg+xml"）保持内联不落盘 */
const EXT_WHITELIST = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp']);

/** data:image/... 内联图可落盘的扩展名：仅认 base64 编码形态（URL 编码形态放弃落盘）。
 *  解析口径与 docxToMd.ts 的 extOfContentType 一致：子类型去 ;参数 后小写比对白名单。
 *  功能组5-20 起导出：mdImageOps.ts 的 Base64→本地互转复用同一落盘口径 */
export function inlineImageExt(src: string): string | null {
  const comma = src.indexOf(',');
  if (comma < 0) return null;
  const meta = src.slice(5, comma).toLowerCase(); // "data:" 之后、"," 之前，如 image/png;base64
  if (!meta.endsWith(';base64')) return null;
  const ext = meta.split('/')[1]?.split(';')[0] ?? '';
  return EXT_WHITELIST.has(ext) ? ext : null;
}

export interface PastedImagePersist {
  /** 落盘改写后的 HTML：head 已剥除、已落盘图的 src 换成 ./assets 相对路径 */
  html: string;
  /** 仍以内联 data: 保留的图片数（无 docPath / 白名单外 / 单图落盘失败），引擎据此轻提示 */
  keptInline: number;
}

/** 把 HTML 里的内联 data:image/... 图片经 savePastedImage 落盘到文档同级 ./assets/，
 *  并把 src 改写成相对路径（savePastedImage 复用既有 Rust 链路，零新增后端命令）。
 *  单图失败不影响其余：失败图保持内联（docx 导入同口径）；未保存文档（docPath 为
 *  null）不落盘、全部保持内联——粘贴永不打断 */
export async function persistPasteImages(html: string, docPath: string | null, upload?: (data: string, ext: string) => Promise<string>): Promise<PastedImagePersist> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const imgs = Array.from(doc.body.querySelectorAll<HTMLImageElement>('img[src^="data:image/"]'));
  if (!docPath && !upload) return { html: doc.body.innerHTML, keptInline: imgs.length };
  let keptInline = 0;
  for (const img of imgs) {
    const src = img.getAttribute('src') ?? '';
    const ext = inlineImageExt(src);
    if (!ext) {
      keptInline += 1;
      continue;
    }
    try {
      const data = src.slice(src.indexOf(',') + 1);
      const url = upload ? await upload(data, ext) : (await savePastedImage(docPath!, data, ext)).relPath;
      img.setAttribute('src', url);
    } catch {
      keptInline += 1; // 单图落盘失败：该图保持内联，不让一次粘贴整体失败
    }
  }
  return { html: doc.body.innerHTML, keptInline };
}

/** 剪贴板 text/html → Markdown。空输入 / 消毒后无正文 / 转换结果为空白一律返回 ''，
 *  由引擎兜底纯文本；异常同样向上抛（引擎 catch 后回退纯文本 + 轻提示） */
export async function clipboardHtmlToMarkdown(html: string): Promise<string> {
  if (!html) return '';
  // 预清洗：无语义标签连内容摘除；注释节点必须先收集再删（边走边删会打乱 TreeWalker）
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style, script, meta, link, title, noscript').forEach((el) => el.remove());
  const comments: Comment[] = [];
  const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT);
  while (walker.nextNode()) comments.push(walker.currentNode as Comment);
  comments.forEach((n) => n.parentNode?.removeChild(n));

  const [purify, gfm, turndownMod] = await Promise.all([
    import('dompurify'),
    import('turndown-plugin-gfm'),
    import('turndown'),
  ]);
  // turndown 类型声明是 export =（老 CJS 包）：动态 import 按类型给的是构造器本体，
  // 但 Vite 实际解析到 browser ESM 构建（export default），运行时只在 .default 上——
  // 双转型对齐两侧（codeLanguage.ts 动态 import 同款惯例）
  const Turndown = (turndownMod as unknown as { default: typeof TurndownService }).default;

  const clean = purify.default.sanitize(doc.body.innerHTML);
  if (!clean.trim()) return '';
  const td = new Turndown({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**',
  });
  td.use(gfm.tables).use(gfm.strikethrough).use(gfm.taskListItems);
  // Word/网页源里常见 \u00A0：归一成普通空格，避免正文里混入不可见硬空格
  return td.turndown(clean).replace(/\u00A0/g, ' ').trim();
}
