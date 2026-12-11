export default {
  zh: { imageHost: {
    title: '图片上传', mode: '上传图片默认方式', local: '本地目录', host: '图床', provider: '图床类型', oss: '阿里云 OSS',
    username: '用户名或组织', repo: '仓库名', branch: '分支', token: '访问令牌', path: '存储目录',
    region: 'OSS 地域', bucket: 'Bucket', accessKeyId: 'AccessKey ID', accessKeySecret: 'AccessKey Secret', cdnHost: '自定义 HTTPS 域名（可选）',
    useCdn: '使用 jsDelivr 加速', save: '保存图床设置', test: '测试连接', testing: '正在测试…',
    import: '导入已安装版本的配置', imported: '已读取旧配置，请检查后保存', noConfig: '已安装版本没有图床配置',
    saved: '图片上传设置已保存', tested: '连接和配置检查通过', failed: '检查失败，请核对配置、权限和网络',
    modeHint: '本地目录保存到文档旁的 assets；图床模式会将图片上传至所选服务。',
    testHint: '连接测试读取仓库与分支或访问 OSS Bucket，不上传文件；服务端策略仍可能限制实际写入。',
  } },
  en: { imageHost: {
    title: 'Image uploads', mode: 'Default upload destination', local: 'Local folder', host: 'Image host', provider: 'Provider', oss: 'Alibaba Cloud OSS',
    username: 'Owner or organization', repo: 'Repository', branch: 'Branch', token: 'Access token', path: 'Storage directory',
    region: 'OSS region', bucket: 'Bucket', accessKeyId: 'AccessKey ID', accessKeySecret: 'AccessKey Secret', cdnHost: 'Custom HTTPS domain (optional)',
    useCdn: 'Use jsDelivr CDN', save: 'Save image upload settings', test: 'Test connection', testing: 'Testing…',
    import: 'Import installed version settings', imported: 'Previous settings loaded; review and save', noConfig: 'No image host settings found',
    saved: 'Image upload settings saved', tested: 'Connection and configuration check passed', failed: 'Check configuration, permissions and network',
    modeHint: 'Local mode saves to assets beside the document; image host mode uploads to the selected service.',
    testHint: 'The test reads the repository and branch or accesses the OSS bucket without uploading a file; server policy may still restrict writes.',
  } },
};
