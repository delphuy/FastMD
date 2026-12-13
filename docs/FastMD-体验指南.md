# 把灵感，变成看得见的作品

**IDEAS → NOTES → STORIES**　从第一行文字，到一份值得分享的成果。

![由纸张与光线组成的蓝色抽象插画](images/fastmd-hero.png)

> 留一点空间给思考，让每一个想法都有自己的形状。

## 01　从一束灵感开始

这是你的 **FastMD 体验文档**。它既是一份可以阅读的作品，也是一张可以随手修改的画布。

切换顶部的 **编辑 / 分屏 / 阅读**，试着改写一句话。标题会自动汇入大纲，长文档也可以从容导航。

| 现在想做什么 | 从这里开始 | 让它变得更好 |
| :--- | :--- | :--- |
| ✦ 捕捉灵感 | 用闪念收下稍纵即逝的想法 | 需要时归档到文档 |
| ◈ 整理资料 | 打开文件夹，浏览你的工作区 | 搜索、收藏、链接相关文档 |
| ◉ 写作表达 | 用表格、图片、公式和图表讲清楚 | 编辑与预览同步呈现 |
| ↗ 分享成果 | 导出 Word、PDF、HTML 或 EPUB | 把内容带到需要它的地方 |

## 02　让想法流动起来

有时一张图，比一段解释更容易看清全局。下面的流程图由文本描述，可以直接编辑：

```mermaid
flowchart LR
    A["捕捉灵感"] --> B["整理结构"]
    B --> C["写作与预览"]
    C --> D["分享成果"]
    classDef start fill:#dcecff,stroke:#628ee8,color:#15325f,stroke-width:2px
    classDef middle fill:#e8e4ff,stroke:#8c79e6,color:#352b66,stroke-width:2px
    classDef finish fill:#d9f6ec,stroke:#4ebc99,color:#174e40,stroke-width:2px
    class A start
    class B,C middle
    class D finish
```

### 一份值得完成的小清单

- [x] 为新想法留下一句话
- [x] 找到它的结构与方向
- [ ] 添加一张图片、一张表格或一个链接
- [ ] 另存这份文档，开始自己的故事

## 03　让复杂内容也有秩序

### 代码，可以清晰阅读

```typescript
const idea = { title: '从一个想法开始', status: '进行中' };

function nextStep(note: typeof idea) {
  return `把「${note.title}」写成一份清晰的文档`;
}
```

### 公式，可以与文字同行

$$
E = mc^2 \qquad \bar{x} = \frac{1}{n}\sum_{i=1}^{n}x_i
$$

### 资料，可以彼此连接

使用工具栏插入**网络链接、本地文件、图片或表格**；阅读时可以通过右上角的「文档链接」分组查看。图片可保存在本地，也可以按需上传至 OSS、Gitee 或 GitHub 图床。

[访问 FastMD 项目主页](https://github.com/delphuy/FastMD)　·　[下载最新版本](https://github.com/delphuy/FastMD/releases)

## 04　现在，轮到你了

这份示例是一份真正的 Markdown：你可以切换到编辑模式，修改文字、调整表格、替换图片，或者把它另存为自己的第一篇笔记。

> **你的内容，由你掌握。** 文档默认留在本机；版本历史、会话恢复和阅读位置记忆，帮你接着上次继续。

---

*FastMD · 给想法一处安静生长的空间*
