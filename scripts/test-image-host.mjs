import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, createHmac } from 'node:crypto';
import ts from 'typescript';

let source = await readFile(new URL('../src/utils/imageHost.ts', import.meta.url), 'utf8');
source = source.replace("import { call } from '../api/ipc';", "const call = (...args) => globalThis.__imageHostCall(...args);");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { normalizeImageHost, switchImageHost, updateImageHost, mergeImportedImageHost, importedImageHostKinds, normalizeCdnHost, normalizeStoragePath, signOss, testImageHost, uploadImageHost } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

const legacy = { kind: 'gitee', username: 'owner', repo: 'images', branch: 'main', token: 'test-token', path: '图/测试', extraField: '保留' };
let config = normalizeImageHost(legacy);
assert.equal(config.uploadMode, 'host', '旧图床配置应沿用图床模式');
config = updateImageHost(switchImageHost(config, 'github'), { token: 'github-token' });
config = switchImageHost(config, 'gitee');
assert.equal(config.token, 'test-token', '切换服务商后应保留原令牌');
assert.equal(config.extraField, '保留', '迁移时保留旧版未识别字段');
assert.equal(normalizeImageHost(undefined).uploadMode, 'local', '新用户默认使用本地目录');
let existing = updateImageHost(switchImageHost(config, 'github'), { username: 'gh-owner', token: 'gh-secret', repo: 'gh-repo' });
existing = updateImageHost(switchImageHost(existing, 'oss'), { region: 'cn-hangzhou', bucket: 'existing-bucket', accessKeyId: 'existing-id', accessKeySecret: 'existing-secret' });
const merged = mergeImportedImageHost(existing, legacy);
assert.equal(merged.kind, 'gitee', '导入旧配置应切换到来源服务商');
assert.equal(merged.providers.github.token, 'gh-secret', '导入 Gitee 不得覆盖已有 GitHub 令牌');
assert.equal(merged.providers.oss.accessKeySecret, 'existing-secret', '导入 Gitee 不得覆盖已有 OSS 密钥');
assert.equal(merged.providers.gitee.token, 'test-token', '旧 Gitee 令牌应正确导入');
const emptyOss = mergeImportedImageHost(existing, { ...legacy, region: '', bucket: '', accessKeyId: '', accessKeySecret: '' });
assert.equal(emptyOss.providers.oss.bucket, 'existing-bucket', '旧配置中的空 OSS 字段不得擦除已有配置');
const combined = mergeImportedImageHost(undefined, { ...legacy, region: 'cn-shanghai', bucket: 'old-bucket', accessKeyId: 'old-id', accessKeySecret: 'old-secret' });
assert.equal(combined.providers.oss.bucket, 'old-bucket', '旧版平面配置中非空 OSS 字段应保留');
assert.equal(combined.providers.github, undefined, '不能把 Gitee 配置误当 GitHub 配置');
const loadedFlat = normalizeImageHost({ ...legacy, region: 'cn-shanghai', bucket: 'old-bucket', accessKeyId: 'old-id', accessKeySecret: 'old-secret' });
assert.equal(loadedFlat.providers.oss?.bucket, 'old-bucket', '直接加载旧版平面设置也应保留 OSS 配置');
assert.deepEqual(importedImageHostKinds(legacy), ['gitee'], '单份旧仓库配置不应误报为三个服务商');
const repoCdn = { ...legacy, cdnHost: 'https://repo-cdn.example' };
assert.deepEqual(importedImageHostKinds(repoCdn), ['gitee'], '旧版共享域名不能被误判为 OSS 配置');
const withOssCdn = updateImageHost(existing, { cdnHost: 'https://oss-cdn.example' });
assert.equal(mergeImportedImageHost(withOssCdn, repoCdn).providers.oss.cdnHost, 'https://oss-cdn.example', '导入仓库图床时不能覆盖已有 OSS 域名');
assert.equal(normalizeImageHost(repoCdn).providers.oss, undefined, '共享域名不能创建虚假的 OSS 配置');
const multi = { kind: 'gitee', providers: { gitee: legacy, github: { username: 'github-owner', repo: 'github-repo', token: 'github-secret' }, oss: { region: 'cn-beijing', bucket: 'multi-bucket', accessKeyId: 'oss-id', accessKeySecret: 'oss-secret' } } };
const allHosts = mergeImportedImageHost(undefined, multi);
assert.equal(allHosts.providers.github.token, 'github-secret', '多服务商来源应导入 GitHub');
assert.equal(allHosts.providers.oss.accessKeySecret, 'oss-secret', '多服务商来源应导入 OSS');
assert.deepEqual(importedImageHostKinds(multi).sort(), ['gitee', 'github', 'oss'], '多服务商来源应准确报告已读取项');
assert.equal(normalizeCdnHost(' images.example.com '), 'https://images.example.com', '没有协议的域名应自动补全 HTTPS');
assert.equal(normalizeCdnHost('https://images.example.com/base/'), 'https://images.example.com/base', '自定义路径和结尾斜线应正确处理');
assert.equal(normalizeCdnHost(''), '', '未设置自定义域名时应使用 OSS 原始地址');
for (const invalid of ['http://example.com', 'https://user:pass@example.com', 'https://example.com/?token=secret', 'bad domain']) {
  assert.throws(() => normalizeCdnHost(invalid), e => e.code === 'INVALID_CDN_URL', '非法域名应提供稳定错误码');
}

const oss = { ...config, kind: 'oss', region: 'cn-hangzhou', bucket: 'examplebucket', accessKeyId: 'example-id', accessKeySecret: 'example-secret' };
assert.equal(normalizeImageHost({ ...oss, kind: 'aliyun', providers: {} }).kind, 'oss', '旧版阿里云类型应识别为 OSS');
assert.equal(normalizeStoragePath({ ...oss, path: 'oss://examplebucket/目录/图片/' }), '目录/图片', 'OSS 控制台地址应还原为桶内目录');
assert.equal(normalizeStoragePath({ ...oss, path: '普通/目录/' }), '普通/目录', '普通目录路径应保留');
for (const path of ['oss://otherbucket/目录', 'oss://examplebucket/目录?x=1', 'https://example.com/目录', '目录//图片']) {
  assert.throws(() => normalizeStoragePath({ ...oss, path }), e => e.code === 'INVALID_STORAGE_PATH', '错误的存储目录应提供稳定错误码');
}
const timestamp = '20250411T064124Z', date = '20250411', region = 'cn-hangzhou';
const result = await signOss(oss, 'test.png', 'image/png', false, new Date('2025-04-11T06:41:24Z'));
const headers = `content-type:image/png\nx-oss-content-sha256:UNSIGNED-PAYLOAD\nx-oss-date:${timestamp}\n`;
const canonical = `PUT\n/examplebucket/test.png\n\n${headers}\n\nUNSIGNED-PAYLOAD`;
const digest = createHash('sha256').update(canonical).digest('hex');
const scope = `${date}/${region}/oss/aliyun_v4_request`;
const sign = (key, text) => createHmac('sha256', key).update(text).digest();
const key = sign(sign(sign(sign('aliyun_v4example-secret', date), region), 'oss'), 'aliyun_v4_request');
const signature = createHmac('sha256', key).update(`OSS4-HMAC-SHA256\n${timestamp}\n${scope}\n${digest}`).digest('hex');
assert.equal(result.authorization, `OSS4-HMAC-SHA256 Credential=example-id/${scope},Signature=${signature}`, 'OSS V4 签名应与独立实现一致');
const official = 'PUT\n/examplebucket/exampleobject\n\ncontent-disposition:attachment\ncontent-length:3\ncontent-md5:ICy5YqxZB1uWSwcVLSNLcA==\ncontent-type:text/plain\nx-oss-content-sha256:UNSIGNED-PAYLOAD\nx-oss-date:20250411T064124Z\n\ncontent-disposition;content-length\nUNSIGNED-PAYLOAD';
const officialHash = createHash('sha256').update(official).digest('hex');
assert.equal(officialHash, 'c46d96390bdbc2d739ac9363293ae9d710b14e48081fcb22cd8ad54b63136eca', '规范化请求必须匹配官方示例');
const officialKey = Buffer.from('3543b7686e65eda71e5e5ca19d548d78423c37e8ddba4dc9d83f90228b457c76', 'hex');
assert.equal(createHmac('sha256', officialKey).update(`OSS4-HMAC-SHA256\n${timestamp}\n${scope}\n${officialHash}`).digest('hex'), '053edbf550ebd239b32a9cdfd93b0b2b3f2d223083aa61f75e9ac16856d61f23', '官方示例签名应一致');

let last;
globalThis.__imageHostCall = async (...args) => { last = args; return 'https://example.com/image.png'; };
await testImageHost(config);
assert.equal(last[1].request.test, true, '连接测试不得上传文件');
assert.equal(last[1].request.data, null, '连接测试不得携带图片');
const resultUrl = await uploadImageHost(config, new File(['test'], '照片.png', { type: 'image/png' }), 'dGVzdA==');
assert.equal(resultUrl, 'https://example.com/image.png');
assert.match(last[1].request.path, /^图\/测试\/[a-f\d-]+\.png$/i, '文件路径保留用户目录并使用不冲突文件名');
let called = false;
globalThis.__imageHostCall = async () => { called = true; return 'https://example.com/image.png'; };
await assert.rejects(() => testImageHost({ ...oss, cdnHost: 'bad domain' }), e => e.code === 'INVALID_CDN_URL', '连接测试应提前检查自定义域名');
assert.equal(called, false, '错误域名不应触发网络请求');
const ossUrl = await uploadImageHost({ ...oss, cdnHost: 'images.example.com/base' }, new File(['test'], 'test.png', { type: 'image/png' }), 'dGVzdA==');
assert.match(ossUrl, /^https:\/\/images\.example\.com\/base\//, '上传后应使用补全协议的自定义域名');
console.log('图床旧配置迁移、服务商切换、OSS V4 签名及请求检查通过');
