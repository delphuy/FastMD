/**
 * 导出域词条（功能组 4）：F17 单文件 Markdown 导出（引用图片转 Base64 内嵌）、
 * F16 EPUB 导出与 F18 CSS 模板批量导出的消费文案。
 * 键名空间 export.singleMd.*：empty = 空文档门禁；exported = 成功回执（内嵌数）；
 * imageFailed = 部分图片无法内嵌的降级提示（失败数）。
 * 键名空间 export.epub.*：dialogTitle = 弹窗标题；bookTitle/bookAuthor = 表单字段；
 * splitLabel/splitH1/splitH2 = 切章级别单选；exported = 成功回执（{n} 章 {m} 图）；
 * imageFailed = 部分图片拉取失败的降级提示（失败数）。确认/取消按钮复用 dialog.*。
 * 键名空间 export.batch.*（F18）：dialogTitle = 批量导出弹窗标题；
 * sources* = 源文件多选（pick 入口 / empty 空态）；outDir* = 输出目录；
 * format* = html|pdf 单选（pdf 标注依赖系统 Edge）；template* = CSS 模板管理
 * （none 不套模板 / delete 删除选中模板 / placeholder 存模板命名 / saveCurrent
 *  当前文档样式存为模板 / saved、deleted 回执）；edgeMissing = probe_edge 门禁文案；kernelHint = 渲染内核
 * 未就绪提示；start/running{k,n}/stop = 执行按钮与进度；cancelled{ok,fail} /
 * done{ok,fail} = 收尾汇总；itemFailed{name,msg} = 单文件失败条目。
 */
export default {
  zh: {
    export: {
      singleMd: {
        empty: '没有可导出的内容',
        exported: '已导出单文件：{path}（内嵌 {n} 张图片）',
        imageFailed: '{n} 张图片无法内嵌，已保留原引用',
      },
      epub: {
        dialogTitle: '导出 EPUB 电子书',
        bookTitle: '书名',
        bookAuthor: '作者',
        splitLabel: '章节切分',
        splitH1: '按一级标题（H1）',
        splitH2: '按一、二级标题（H1/H2）',
        exported: '已导出 EPUB：{path}（{n} 章，{m} 张图片）',
        imageFailed: '{n} 张图片无法嵌入，已保留原地址',
      },
      batch: {
        dialogTitle: '批量导出',
        sourcesLabel: '源文件（.md）',
        sourcesPick: '选择文件',
        sourcesEmpty: '尚未选择源文件',
        outDirLabel: '输出目录',
        outDirPick: '选择目录',
        outDirEmpty: '尚未选择输出目录',
        formatLabel: '导出格式',
        formatHtml: 'HTML',
        formatPdf: 'PDF（依赖系统 Edge）',
        templateLabel: 'CSS 模板',
        templateNone: '不使用模板',
        templateDelete: '删除',
        templatePlaceholder: '模板名',
        saveCurrent: '当前文档样式存为模板',
        templateSaved: '已保存模板：{name}',
        templateDeleted: '已删除模板：{name}',
        edgeMissing: '未检测到系统 Edge，PDF 导出不可用，可选择 HTML',
        kernelHint: '渲染内核尚未就绪，请先打开一个 Markdown 文档后重试',
        start: '开始导出',
        running: '正在导出 {k}/{n}…',
        stop: '停止',
        cancelled: '已取消：成功 {ok} 个，失败 {fail} 个',
        done: '导出完成：成功 {ok} 个，失败 {fail} 个',
        itemFailed: '{name}：{msg}',
      },
    },
  },
  en: {
    export: {
      singleMd: {
        empty: 'Nothing to export',
        exported: 'Exported single file: {path} ({n} image(s) embedded)',
        imageFailed: '{n} image(s) could not be embedded and were kept as-is',
      },
      epub: {
        dialogTitle: 'Export EPUB eBook',
        bookTitle: 'Title',
        bookAuthor: 'Author',
        splitLabel: 'Chapter split',
        splitH1: 'By top-level headings (H1)',
        splitH2: 'By H1 and H2 headings',
        exported: 'Exported EPUB: {path} ({n} chapter(s), {m} image(s))',
        imageFailed: '{n} image(s) could not be embedded and were kept as-is',
      },
      batch: {
        dialogTitle: 'Batch Export',
        sourcesLabel: 'Source files (.md)',
        sourcesPick: 'Choose files',
        sourcesEmpty: 'No source files selected',
        outDirLabel: 'Output folder',
        outDirPick: 'Choose folder',
        outDirEmpty: 'No output folder selected',
        formatLabel: 'Format',
        formatHtml: 'HTML',
        formatPdf: 'PDF (requires system Edge)',
        templateLabel: 'CSS template',
        templateNone: 'No template',
        templateDelete: 'Delete',
        templatePlaceholder: 'Template name',
        saveCurrent: 'Save current style as template',
        templateSaved: 'Template saved: {name}',
        templateDeleted: 'Template deleted: {name}',
        edgeMissing: 'System Edge not detected; PDF export is unavailable, HTML works',
        kernelHint: 'Renderer not ready yet; open a Markdown document first, then retry',
        start: 'Start export',
        running: 'Exporting {k}/{n}…',
        stop: 'Stop',
        cancelled: 'Cancelled: {ok} succeeded, {fail} failed',
        done: 'Export finished: {ok} succeeded, {fail} failed',
        itemFailed: '{name}: {msg}',
      },
    },
  },
};
