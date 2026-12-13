# FastMD 架构说明

FastMD 使用 Tauri 2、Rust、Vue 3、TypeScript、Vite 和 Pinia 构建。Windows 使用 WebView2；代码仓库地址为 [delphuy/FastMD](https://github.com/delphuy/FastMD)。

## 分层

- `src/views/Workbench.vue` 编排工作区、标签、编辑器、文档操作和界面。
- `src/adapters/` 隔离 Markdown（md-editor-v3）、Markhtml（wangEditor）和代码（CodeMirror）编辑内核；业务层通过统一句柄调用。
- `src/components/`、`src/stores/`、`src/composables/` 和 `src/utils/` 分别承载组件、状态、组合逻辑和通用方法；重型编辑器与预览组件按需加载。
- `src/api/` 定义前端 IPC 封装，`src-tauri/src/commands/` 负责命令入口，`src-tauri/src/services/` 承载文件、工作区、图片、会话和导出等逻辑。

## 数据与安全边界

磁盘访问由 Rust 处理，用户选择、打开或恢复的路径经运行时授权；本地媒体使用 Tauri 资源协议加载。后端错误通过稳定错误码传给前端。设置、会话和便携数据目录由 `paths_service` 统一解析；便携版保留程序同级的 `fastmd-data`。

更新检查和用户选择的网络图片、图床功能涉及网络；图床配置和用户数据不属于源码。项目中保留的第三方依赖及其许可证不因产品更名而改变。

## 构建

安装依赖后运行 `npm run build` 检查并构建前端；Windows 安装版使用 `npx tauri build --bundles nsis --ci`。Windows 便携版须使用内嵌前端的 release 可执行文件，与同架构的 `WebView2Loader.dll` 和 `fastmd-data` 一同交付；`scripts/prepare-portable.mjs` 可组装并更新便携目录。发布配置见 [release.yml](../.github/workflows/release.yml)。

下列历史设计资料用于解释部分实现取舍，具体行为以当前代码为准：[Word 转换](plan-word-convert.md)、[代码与 PDF](plan-code-editor-pdf.md)、[Word 转换调研](research-word-convert-open-source.md)。
