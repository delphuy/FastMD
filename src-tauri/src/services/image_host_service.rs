//! 图床网络请求。服务商域名由程序固定生成；错误不包含凭据或请求 URL。
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{Client, Url};
use crate::error::{AppError, AppResult};
use crate::models::ImageHostRequest;

fn simple(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.') && value != "." && value != ".."
}
fn segments(value: &str) -> bool {
    !value.is_empty() && value.len() <= 1024 && value.split('/').all(|s| !s.is_empty() && s != "." && s != ".." && !s.chars().any(|c| c.is_control() || c == '\\'))
}
fn uri(base: &str, parts: &[&str]) -> AppResult<Url> {
    let mut url = Url::parse(base).map_err(|_| AppError::InvalidArg("图床地址无效".into()))?;
    { let mut path = url.path_segments_mut().map_err(|_| AppError::InvalidArg("图床路径无效".into()))?;
      path.pop_if_empty();
      for part in parts { for item in part.split('/') { path.push(item); } }
    }
    Ok(url)
}
fn fail_status(status: reqwest::StatusCode) -> AppError {
    AppError::Io(format!("图床服务返回 HTTP {}", status.as_u16()))
}
pub async fn request(req: ImageHostRequest) -> AppResult<String> {
    let client = Client::builder().redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(25)).user_agent("FastMD/0.7")
        .build().map_err(|_| AppError::Internal("无法初始化图床连接".into()))?;
    let is_oss = req.provider == "oss";
    if !matches!(req.provider.as_str(), "github" | "gitee" | "oss") {
        return Err(AppError::InvalidArg("不支持的图床类型".into()));
    }
    if is_oss {
        if !simple(&req.region) || !simple(&req.bucket) || !req.region.starts_with("cn-") && !req.region.contains('-') || req.authorization.is_empty() || req.timestamp.len() != 16 || (!req.test && !segments(&req.path)) {
            return Err(AppError::InvalidArg("OSS 配置不完整或格式无效".into()));
        }
        let base = format!("https://{}.oss-{}.aliyuncs.com/", req.bucket, req.region);
        let url = if req.test { Url::parse(&base).map_err(|_| AppError::InvalidArg("OSS 地址无效".into()))? } else { uri(&base, &[&req.path])? };
        let mut builder = if req.test { client.get(url.clone()) } else { client.put(url.clone()) };
        builder = builder.header("Authorization", &req.authorization).header("x-oss-date", &req.timestamp)
            .header("x-oss-content-sha256", "UNSIGNED-PAYLOAD");
        if !req.test {
            let bytes = STANDARD.decode(req.data.as_deref().unwrap_or("")).map_err(|_| AppError::InvalidArg("图片数据无效".into()))?;
            if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 { return Err(AppError::InvalidArg("图片为空或超过 20 MB".into())); }
            builder = builder.header("Content-Type", &req.content_type).body(bytes);
        }
        let response = builder.send().await.map_err(|_| AppError::Io("连接 OSS 失败".into()))?;
        if !response.status().is_success() { return Err(fail_status(response.status())); }
        return Ok(if req.test { String::new() } else { url.to_string() });
    }
    if !simple(&req.owner) || !simple(&req.repo) || !segments(&req.branch) || req.token.is_empty() || (!req.test && !segments(&req.path)) {
        return Err(AppError::InvalidArg("仓库图床配置不完整或格式无效".into()));
    }
    let base = if req.provider == "github" { "https://api.github.com/repos/" } else { "https://gitee.com/api/v5/repos/" };
    let mut url = if req.test { uri(base, &[&req.owner, &req.repo])? } else { uri(base, &[&req.owner, &req.repo, "contents", &req.path])? };
    if req.provider == "gitee" && req.test { url.query_pairs_mut().append_pair("access_token", &req.token); }
    let mut builder = if req.test { client.get(url) } else if req.provider == "github" { client.put(url) } else { client.post(url) };
    if req.provider == "github" { builder = builder.bearer_auth(&req.token).header("Accept", "application/vnd.github+json"); }
    if !req.test {
        let data = req.data.as_deref().unwrap_or("");
        if data.is_empty() || data.len() > 28 * 1024 * 1024 || STANDARD.decode(data).is_err() { return Err(AppError::InvalidArg("图片数据无效或超过 20 MB".into())); }
        let mut body = serde_json::json!({"message": "上传图片", "content": data, "branch": req.branch});
        if req.provider == "gitee" { body["access_token"] = serde_json::Value::String(req.token.clone()); }
        builder = builder.json(&body);
    }
    let response = builder.send().await.map_err(|_| AppError::Io("连接图床服务失败".into()))?;
    if !response.status().is_success() { return Err(fail_status(response.status())); }
    if req.test {
        let value: serde_json::Value = response.json().await.map_err(|_| AppError::Io("图床服务响应无效".into()))?;
        let permission = value.pointer("/permissions/push").or_else(|| value.pointer("/permission/push")).and_then(|v| v.as_bool());
        if permission == Some(false) { return Err(AppError::PermissionDenied("图床仓库没有写入权限".into())); }
        if permission.is_none() { return Err(AppError::PermissionDenied("无法确认图床仓库的写入权限".into())); }
        let mut branch_url = uri(base, &[&req.owner, &req.repo, "branches"])?;
        branch_url.path_segments_mut().map_err(|_| AppError::InvalidArg("分支无效".into()))?.push(&req.branch);
        if req.provider == "gitee" { branch_url.query_pairs_mut().append_pair("access_token", &req.token); }
        let mut branch_request = client.get(branch_url);
        if req.provider == "github" { branch_request = branch_request.bearer_auth(&req.token); }
        let branch = branch_request.send().await.map_err(|_| AppError::Io("检查图床分支失败".into()))?;
        if !branch.status().is_success() { return Err(fail_status(branch.status())); }
        return Ok(String::new());
    }
    let raw = if req.provider == "github" { "https://raw.githubusercontent.com/" } else { "https://gitee.com/" };
    let parts: Vec<&str> = if req.provider == "github" { vec![&req.owner, &req.repo, &req.branch, &req.path] } else { vec![&req.owner, &req.repo, "raw", &req.branch, &req.path] };
    Ok(uri(raw, &parts)?.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths_cannot_escape_and_are_encoded() {
        assert!(!segments("a/../secret"));
        assert!(!segments("a\\secret"));
        assert_eq!(uri("https://example.com/", &["目录/图片 1.png"]).unwrap().as_str(), "https://example.com/%E7%9B%AE%E5%BD%95/%E5%9B%BE%E7%89%87%201.png");
    }
}
