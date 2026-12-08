/**
 * 导出域词条（功能组 4）：F17 单文件 Markdown 导出（引用图片转 Base64 内嵌）的
 * 消费文案；F16 export.epub.*、F18 export.batch.* 后续也落此文件。
 * 键名空间 export.singleMd.*：empty = 空文档门禁；exported = 成功回执（内嵌数）；
 * imageFailed = 部分图片无法内嵌的降级提示（失败数）。
 */
export default {
  zh: {
    export: {
      singleMd: {
        empty: '没有可导出的内容',
        exported: '已导出单文件：{path}（内嵌 {n} 张图片）',
        imageFailed: '{n} 张图片无法内嵌，已保留原引用',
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
    },
  },
};
