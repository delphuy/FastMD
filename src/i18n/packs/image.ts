/**
 * ★ 图片增强词条（功能组5-20，i18n 前缀 image.*）。
 *
 * 灯箱（ImageLightbox）与独立图片标签页（ImagePreview 扩展）共用：
 * - toolbar.*：灯箱工具栏悬停提示（不可用时直接展示对应 fail.* 原因）
 * - done.*：四类操作成功轻提示（键名与 mdImageOps.ImageActionOutcome.msg 一一对应）
 * - fail.*：ImageFailReason 稳定码 → 文案映射（组件层负责连字符转驼峰键）
 * - tab.*：独立图片标签页（ImagePreview）专属入口
 * utils 层（mdImageOps）不消费 i18n，全部文案在组件层按结果码取用。
 */
export default {
  zh: {
    image: {
      title: '图片查看',
      close: '关闭',
      zoomIn: '放大',
      zoomOut: '缩小',
      fit: '适应窗口',
      toolbar: {
        compress: '压缩图片',
        replace: '替换图片',
        toBase64: '转为 Base64 内嵌',
        toLocal: '转为本地文件',
      },
      pickTitle: '选择替换图片',
      done: {
        compressed: '已压缩',
        replaced: '已替换',
        toBase64: '已转为 Base64 内嵌',
        toLocal: '已转为本地文件',
      },
      fail: {
        remote: '远程图片不支持此操作',
        noDoc: '文档尚未保存，无法落盘',
        badDataUri: '该 Base64 图片类型不受支持',
        badExt: '该图片格式不受支持',
        notFound: '正文中未找到该图片引用',
        alreadyEmbedded: '已是 Base64 内嵌，无需转换',
        alreadyLocal: '已是本地文件，无需转换',
        unsupportedGif: 'GIF 动图不压缩（重编码会丢动画）',
        unsupportedSvg: 'SVG 矢量图不压缩（重编码会劣化）',
        cancelled: '已取消',
        failed: '操作失败：{detail}',
      },
      tab: {
        compress: '压缩图片',
      },
    },
  },
  en: {
    image: {
      title: 'Image viewer',
      close: 'Close',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      fit: 'Fit to window',
      toolbar: {
        compress: 'Compress image',
        replace: 'Replace image',
        toBase64: 'Convert to Base64 embed',
        toLocal: 'Convert to local file',
      },
      pickTitle: 'Choose a replacement image',
      done: {
        compressed: 'Compressed',
        replaced: 'Replaced',
        toBase64: 'Converted to Base64 embed',
        toLocal: 'Converted to local file',
      },
      fail: {
        remote: 'Remote images are not supported here',
        noDoc: 'The document is not saved yet; cannot write to disk',
        badDataUri: 'This Base64 image type is not supported',
        badExt: 'This image format is not supported',
        notFound: 'Image reference not found in the document',
        alreadyEmbedded: 'Already embedded as Base64',
        alreadyLocal: 'Already a local file',
        unsupportedGif: 'Animated GIF is not compressed (re-encoding drops animation)',
        unsupportedSvg: 'SVG is not compressed (re-encoding degrades vectors)',
        cancelled: 'Cancelled',
        failed: 'Operation failed: {detail}',
      },
      tab: {
        compress: 'Compress image',
      },
    },
  },
};
