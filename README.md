# FastMD

### 把想法，写成看得见的成果

一款本地优先的文档工作台。用 Markdown 整理思路，用富文本记录内容，也能打开代码和常见办公文件。

**捕捉灵感　·　梳理知识　·　专注写作　·　从容分享**

[下载 FastMD](https://github.com/delphuy/FastMD/releases)　·　[打开体验文档](docs/FastMD-体验指南.md)　·　[功能与架构](docs/ARCHITECTURE.md)

![工作台首页展示](https://huigg-img.oss-cn-shanghai.aliyuncs.com/other/3a9e2b2c-d5b7-46e1-8770-ca39673a004a.gif)

*一边写，一边看见结果。编辑、分屏和阅读视图随时切换。*

## 为写作，也为整理

想法不一定从一篇完整文章开始。它可以是一段闪念、一张表格、一份方案，或者文件夹里逐渐积累的资料。FastMD 把这些日常工作放进同一个界面。

| 写得顺手 | 找得到 | 放心得下 |
| :--- | :--- | :--- |
| Markdown 实时预览，表格、图片、链接通过弹窗插入 | 工作区文件树、全文搜索、大纲、收藏与最近打开 | 本地文件、会话恢复与版本历史，让内容始终在自己手中 |

### 写作和阅读，各有合适的空间

- **三种视图**：编辑时专注内容；分屏时实时查看排版；阅读时收起干扰。
- **把复杂内容讲清楚**：表格、任务清单、代码高亮、Mermaid 图表和数学公式都可以写进同一份文档。
- **找到喜欢的节奏**：专注模式、打字机模式、明暗主题、字体与行宽设置，按自己的习惯调整。
![FastMD 分屏写作：左侧编辑 Markdown，右侧实时预览](docs/images/fastmd-workbench.png)

### 不止 Markdown

在同一个工作台中打开 Markdown、`.mh` 富文本以及代码和纯文本文件；Word、Excel、PDF 和图片可以在应用内预览。每种内容使用适合自己的编辑或查看方式。

![FastMD 暗色阅读界面展示代码、流程图和公式](docs/images/fastmd-dark.png)


### 从记录到分享

- **整理资料**：打开文件夹作为工作区，多标签切换，通过搜索、大纲与收藏快速定位。
- **安心写作**：保存前确认未保存修改；会话恢复、版本历史与阅读位置记忆帮助你接着上次继续。
- **随手配图**：图片可保存到文档旁的本地目录，也可按需配置阿里云 OSS、Gitee 或 GitHub 图床。
- **带走成果**：支持导出 Word、PDF、HTML、EPUB 和单文件 Markdown。

## 开始使用

1. 前往 [Releases](https://github.com/delphuy/FastMD/releases) 下载适合你系统的版本。
2. Windows 用户可以选择 **安装版**或**便携版 ZIP**。便携版解压后运行 `FastMD.exe`，并保持它与 `WebView2Loader.dll`、`fastmd-data` 在同一目录。
3. 打开文件或文件夹，或者先看看 [FastMD 体验指南](docs/FastMD-体验指南.md)。启动时没有工作区和已打开文档，指南会自动显示；欢迎页也可随时重新打开。

便携版的配置、会话和历史记录保存在 `fastmd-data`。升级时替换程序与加载器，保留原有数据目录。Windows 需要 WebView2 Runtime；安装版和便携版的数据不会自动互相迁移。

> 文档和设置默认保存在本机。网络图片、图床上传和检查更新需要联网。

## 常用操作

| 操作 | Windows 快捷键 |
| :--- | :--- |
| 新建 / 打开 / 保存 | `Ctrl+N` / `Ctrl+O` / `Ctrl+S` |
| 查找 / 全局搜索 | `Ctrl+F` / `Ctrl+P` |
| 编辑 / 分屏 / 阅读 | `Alt+E` / `Alt+W` / `Alt+R` |
| 设置 / 编辑器全屏 | `F1` / `F11` |

## 开发与构建

FastMD 使用 Tauri 2、Rust、Vue 3 和 TypeScript。Markdown、富文本与代码编辑器通过适配层隔离；本地文件操作由 Rust 后端处理。

```bash
npm install
npm run tauri dev                      # 开发
npm run build                          # 前端类型检查与构建
(cd src-tauri && cargo test)           # Rust 测试
npm run tauri build -- --bundles nsis  # Windows 安装包
```

Windows 便携版需先构建前端，并以 `cargo build --manifest-path src-tauri/Cargo.toml --release --features tauri/custom-protocol` 生成内嵌前端的正式程序，再使用 `scripts/prepare-portable.mjs` 组装程序、同架构的 WebView2 加载器和数据目录。完整构建与兼容性说明见 [架构文档](docs/ARCHITECTURE.md) 和 [发布流程](.github/workflows/release.yml)。仓库中的 `vendor/schemars` 是构建所需的依赖补丁。

### Windows 构建补充说明

- 组装便携目录：`node scripts/prepare-portable.mjs 程序路径 加载器路径`；该脚本保留已有 `fastmd-data`，并检查程序与加载器架构。
- 发布 ZIP 仅能从独立的空数据目录生成：`python scripts/package-portable.py 便携目录 输出ZIP路径`。
- 本机 Windows GNU 工具链如果运行 Rust 测试时报 `0xc0000139`，可在 `src-tauri` 目录设置 `CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUNNER` 为 `python ../scripts/test-rust-windows.py`；测试完成后清除该环境变量。
- `src-tauri/windows/WebView2Loader.dll` 对应当前 `webview2-com-sys` 的 Windows x64 加载器；升级依赖或构建其他架构时需同步更换。
