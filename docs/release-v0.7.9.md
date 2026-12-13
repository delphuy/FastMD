# FastMD v0.7.9

## 更新检查

- 修复 GitHub 匿名 API 限流时无法检查更新的问题；限流时自动检查公开发布页，安装包尚未上传时提供发布页链接。

## 图片与编辑

- 支持本地目录、Gitee、GitHub 和阿里云 OSS 图片上传；修复网络图片弹窗、Gitee 图片显示及 OSS 地址兼容问题。
- 完善表格、网络链接、本地文件链接和阅读模式链接面板。

## 数据与安装

- 修复未命名文档关闭、并发保存、闪念、会话恢复和版本历史中的数据安全问题。
- 修复便携版启动和 Windows 安装包缺少 WebView2 加载器的问题，限制更新下载的重定向目标。

Windows 提供安装版 `FastMD_0.7.9_x64-setup.exe` 和便携版 `FastMD_0.7.9_x64-portable.zip`。便携版解压后运行 `FastMD.exe`，请保持程序、`WebView2Loader.dll` 和 `fastmd-data` 在同一目录；升级时保留已有的 `fastmd-data`。两种版本的数据不会自动互相迁移，目标机器需要安装 WebView2 Runtime。
