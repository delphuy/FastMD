import { call } from './ipc';
import type { CssTemplateMeta, EpubPayload } from './types';

/** 导出 HTML：写到应用内选择器给定的路径（Rust 侧原子写 + 目录授权） */
export const exportHtml = (html: string, path: string) =>
  call<string>('export_html', { html, path });

/** 导出 Word（docx）：二进制 payload（Tauri v2 IPC 原生支持 Uint8Array），
 *  写到应用内选择器给定的路径 */
export const exportDocx = (data: Uint8Array, path: string) =>
  call<string>('export_docx', { data, path });

/** 导出 PDF：前端传自包含 HTML 文档（convert/printDoc.ts 产物）；
 *  Rust 侧写临时文件 → 调系统 Edge headless --print-to-pdf（Chromium 打印引擎，
 *  矢量文字型 PDF）→ 读回 → 写入选择器给定的路径。
 *  未检测到 Edge 时抛错（引导用「打印 PDF」） */
export const exportPdf = (html: string, path: string) =>
  call<string>('export_pdf', { html, path });

/** 导出 PNG：前端把 SVG 栅格化后的字节传过来（同 exportDocx 的二进制形态），
 *  写到应用内选择器给定的路径 */
export const exportPng = (data: Uint8Array, path: string) =>
  call<string>('export_png', { data, path });

/** 导出长图：前端传自包含 HTML（convert/longImage.ts 产物）与截图宽度（CSS px）；
 *  Rust 侧调系统 Edge headless 两趟——量高度、整页截图——写 PNG 到选择器给定路径。
 *  未检测到 Edge 时抛错 */
export const exportLongImage = (html: string, width: number, path: string) =>
  call<string>('export_long_image', { html, width, path });

/** 导出 EPUB 电子书（功能组4-16）：前端切好章节、收齐图片整包递交
 *  （convert/mdToEpub.ts 产物），Rust 侧生成 OPF/nav/ncx 目录文件并
 *  打包（mimetype 首项 Stored 的 OCF 铁则）写到选择器给定的路径 */
export const exportEpub = (payload: EpubPayload, path: string) =>
  call<string>('export_epub', { payload, path });

/** 探测系统 Edge 是否可用（功能组4-18 批量导出 PDF 前置门禁）：
 *  false 时批量弹窗置灰 PDF 选项并提示改用 HTML */
export const probeEdge = () => call<boolean>('probe_edge');

/** 列出已存 CSS 模板（功能组4-18）：应用内部数据目录 css-templates/*.css，
 *  name = 文件名去扩展名，css = 全文；按名称排序 */
export const listCssTemplates = () => call<CssTemplateMeta[]>('list_css_templates');

/** 保存 CSS 模板（同名覆盖）：name 做文件名安全校验（穿越/非法字符拒绝），
 *  返回落库后的模板元数据 */
export const saveCssTemplate = (name: string, css: string) =>
  call<CssTemplateMeta>('save_css_template', { name, css });

/** 删除 CSS 模板：不存在报 NOT_FOUND */
export const deleteCssTemplate = (name: string) => call<void>('delete_css_template', { name });
