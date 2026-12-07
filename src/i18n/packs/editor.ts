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
    },
  },
};
