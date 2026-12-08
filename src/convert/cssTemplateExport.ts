/**
 * ★ CSS 模板批量导出组装（功能组4-18）。
 *
 * buildStyledDocument 复用 printDoc.buildPrintDocument（同一套运行样式收集 + 图片
 * 内联 + 打印骨架），仅通过 extraCss 在收集样式之后追加模板 CSS（排在最后以压过
 * 应用样式）。单文件导出与批量导出必须产出同一版式——既有 doExportPdf/doExportHtml
 * 的调用点零改动，行为完全一致。
 *
 * printDoc 链路静态拉着 docxAssets（fetch/字节内联）较重，与 Workbench 的
 * doExportPdf 同口径：由调用方动态 import 本模块，不进首屏 chunk（D4）。
 */

/** 组装带模板 CSS 的自包含导出文档（HTML 单文件与 PDF 打印共用同一骨架）
 * @param contentHtml 预览快照 innerHTML（批量导出 = renderMarkdownHeadless 产物）
 * @param extraCss CSS 模板全文；空串/不传 = 与既有导出完全一致 */
export async function buildStyledDocument(contentHtml: string, extraCss?: string): Promise<string> {
  const { buildPrintDocument } = await import('./printDoc');
  return buildPrintDocument(contentHtml, { extraCss });
}
