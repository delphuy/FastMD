/**
 * 导出域词条（功能组 4）：F17 单文件 Markdown 导出（引用图片转 Base64 内嵌）与
 * F16 EPUB 导出的消费文案；F18 export.batch.* 后续也落此文件。
 * 键名空间 export.singleMd.*：empty = 空文档门禁；exported = 成功回执（内嵌数）；
 * imageFailed = 部分图片无法内嵌的降级提示（失败数）。
 * 键名空间 export.epub.*：dialogTitle = 弹窗标题；bookTitle/bookAuthor = 表单字段；
 * splitLabel/splitH1/splitH2 = 切章级别单选；exported = 成功回执（{n} 章 {m} 图）；
 * imageFailed = 部分图片拉取失败的降级提示（失败数）。确认/取消按钮复用 dialog.*。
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
    },
  },
};
