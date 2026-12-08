/**
 * ★ 编辑器通用文案（i18n）。
 *
 * 首个消费方是「段落级操作」（功能组1-4）：右键菜单段落项、行侧手柄提示、
 * 阅读态段落源码浮层。后续编辑器级功能词条（如粘贴转换 editor.paste.*）
 * 按命名空间并列追加于此包，避免新建平行包。
 */
export default {
  zh: {
    editor: {
      paragraph: {
        // 右键菜单 / 手柄按钮
        moveUp: '上移段落',
        moveDown: '下移段落',
        duplicate: '复制段落',
        // 行侧手柄拖拽提示
        dragTip: '拖拽移动段落',
        // 阅读态段落源码浮层
        sourceTitle: '段落源码',
        sourceLine: '第 {line} 行起',
        copySource: '复制源码',
        copied: '已复制',
        jumpEdit: '跳到该段编辑',
      },
      // 富文本粘贴转换（功能组5-19）
      paste: {
        convertFailed: '富文本转换失败，已按纯文本插入',
        imgNotSaved: '粘贴的图片未能保存为文件，已内联保留（保存文档后重新粘贴可落盘）',
      },
    },
  },
  en: {
    editor: {
      paragraph: {
        moveUp: 'Move paragraph up',
        moveDown: 'Move paragraph down',
        duplicate: 'Duplicate paragraph',
        dragTip: 'Drag to move paragraph',
        sourceTitle: 'Paragraph source',
        sourceLine: 'From line {line}',
        copySource: 'Copy source',
        copied: 'Copied',
        jumpEdit: 'Jump to edit this paragraph',
      },
      paste: {
        convertFailed: 'Rich text conversion failed; inserted as plain text',
        imgNotSaved: 'Pasted images could not be saved as files and were kept inline; save the document and paste again to persist them',
      },
    },
  },
};
