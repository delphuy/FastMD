import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, createHmac } from 'node:crypto';
import ts from 'typescript';

let source = await readFile(new URL('../src/utils/imageHost.ts', import.meta.url), 'utf8');
source = source.replace("import { call } from '../api/ipc';", "const call = (...args) => globalThis.__imageHostCall(...args);");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { normalizeImageHost, switchImageHost, updateImageHost, signOss, testImageHost, uploadImageHost } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

const legacy = { kind: 'gitee', username: 'owner', repo: 'images', branch: 'main', token: 'test-token', path: '图/测试', extraField: '保留' };
let config = normalizeImageHost(legacy);
assert.equal(config.uploadMode, 'host', '旧图床配置应沿用图床模式');
config = updateImageHost(switchImageHost(config, 'github'), { token: 'github-token' });
config = switchImageHost(config, 'gitee');
assert.equal(config.token, 'test-token', '切换服务商后应保留原令牌');
assert.equal(config.extraField, '保留', '迁移时保留旧版未识别字段');
assert.equal(normalizeImageHost(undefined).uploadMode, 'local', '新用户默认使用本地目录');

const oss = { ...config, kind: 'oss', region: 'cn-hangzhou', bucket: 'examplebucket', accessKeyId: 'example-id', accessKeySecret: 'example-secret' };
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
console.log('图床旧配置迁移、服务商切换、OSS V4 签名及请求检查通过');
