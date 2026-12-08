use std::path::Path;

use base64::{engine::general_purpose::STANDARD, Engine as _};

use crate::error::{AppError, AppResult};
use crate::models::SavedImage;
use crate::services::fs_service;

const ALLOWED_EXTS: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];

/// 粘贴图片落盘：写入当前文档同级 `assets/` 目录，文件名 `img-<uuid>.<ext>`，原子写。
/// 返回绝对路径与相对路径（相对当前 md，保证文档可整体搬迁）。
pub fn save_pasted_image(doc_path: &Path, data_base64: &str, ext: &str) -> AppResult<SavedImage> {
    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    if !ALLOWED_EXTS.contains(&ext.as_str()) {
        return Err(AppError::Unsupported(format!("不支持的图片格式: {ext}")));
    }
    let doc_path = doc_path
        .parent()
        .ok_or_else(|| AppError::InvalidArg("文档没有父目录，请先保存文档".into()))?;

    let bytes = STANDARD
        .decode(data_base64)
        .map_err(|e| AppError::InvalidArg(format!("图片数据 Base64 解码失败: {e}")))?;
    if bytes.is_empty() {
        return Err(AppError::InvalidArg("图片数据为空".into()));
    }

    let assets_dir = doc_path.join("assets");
    let file_name = format!("img-{}.{}", uuid::Uuid::new_v4().simple(), ext);
    let abs = assets_dir.join(&file_name);
    fs_service::write_atomic(&abs, &bytes)?;

    Ok(SavedImage {
        abs_path: abs.to_string_lossy().into_owned(),
        rel_path: format!("./assets/{file_name}"),
        file_name,
    })
}

/// 扩展名 → MIME 映射：`image_to_base64` 生成 data URI 头部用。
/// 白名单内七种格式全部可内嵌；不在表内的一律拒绝（跟 ALLOWED_EXTS 同口径）
fn ext_mime(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        "bmp" => Some("image/bmp"),
        _ => None,
    }
}

/// 覆盖写回图片字节（功能组5-20 图片增强）：前端 Canvas 完成 jpg/webp 重编码后，
/// 把 Base64 字节**原地覆盖**到既有图片文件上——路径不变，正文引用无需改动。
/// 只信任目标文件自身扩展名（仍在白名单内），不改格式、不改名、不另存。
pub fn write_image_bytes(target_path: &Path, data_base64: &str) -> AppResult<()> {
    let ext = target_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.trim_start_matches('.').to_ascii_lowercase())
        .ok_or_else(|| AppError::InvalidArg("目标图片没有扩展名".into()))?;
    if !ALLOWED_EXTS.contains(&ext.as_str()) {
        return Err(AppError::Unsupported(format!("不支持的图片格式: {ext}")));
    }
    let bytes = STANDARD
        .decode(data_base64)
        .map_err(|e| AppError::InvalidArg(format!("图片数据 Base64 解码失败: {e}")))?;
    if bytes.is_empty() {
        return Err(AppError::InvalidArg("图片数据为空".into()));
    }
    // 只允许覆盖已存在的图片：目标丢失时宁可报错也不在原地凭空造一张新图
    if !target_path.is_file() {
        return Err(AppError::NotFound(format!(
            "目标图片不存在: {}",
            target_path.display()
        )));
    }
    fs_service::write_atomic(target_path, &bytes)
}

/// 读取本地图片为 data URI（`data:<mime>;base64,...`，功能组5-20 图片增强）：
/// 供「本地图片 ⇄ Base64 内嵌互转」的本地→内嵌方向使用。
/// 仅放行白名单格式；文件缺失走 io::Error → NotFound 的既有映射。
pub fn image_to_base64(abs_path: &Path) -> AppResult<String> {
    let ext = abs_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.trim_start_matches('.').to_ascii_lowercase())
        .ok_or_else(|| AppError::InvalidArg("图片没有扩展名".into()))?;
    if !ALLOWED_EXTS.contains(&ext.as_str()) {
        return Err(AppError::Unsupported(format!("不支持的图片格式: {ext}")));
    }
    let mime =
        ext_mime(&ext).ok_or_else(|| AppError::Unsupported(format!("不支持的图片格式: {ext}")))?;
    let bytes = std::fs::read(abs_path)?;
    if bytes.is_empty() {
        return Err(AppError::InvalidArg("图片文件内容为空".into()));
    }
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn saves_png_and_returns_relative_path() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("方案.md");
        fs::write(&doc, "x").unwrap();
        // 1x1 PNG 的最小合法 base64
        let png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        let saved = save_pasted_image(&doc, png_b64, "png").unwrap();
        assert!(saved.rel_path.starts_with("./assets/img-"));
        assert!(saved.rel_path.ends_with(".png"));
        assert!(Path::new(&saved.abs_path).exists());
    }

    #[test]
    fn rejects_bad_ext_and_bad_base64() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("a.md");
        fs::write(&doc, "x").unwrap();
        assert!(save_pasted_image(&doc, "aaaa", "exe").is_err());
        assert!(save_pasted_image(&doc, "!!!!not-base64!!!", "png").is_err());
    }

    /// 1x1 PNG 的最小合法 base64（与上方用例同源）
    const TINY_PNG_B64: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    #[test]
    fn write_image_bytes_overwrites_and_roundtrips() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("b.md");
        fs::write(&doc, "x").unwrap();
        let saved = save_pasted_image(&doc, TINY_PNG_B64, "png").unwrap();
        let target = Path::new(&saved.abs_path);

        // 原地覆盖写回合法字节
        write_image_bytes(target, TINY_PNG_B64).unwrap();
        // 再读成 data URI：MIME 前缀正确、字节逐一致（覆盖写没损坏内容）
        let uri = image_to_base64(target).unwrap();
        assert!(uri.starts_with("data:image/png;base64,"));
        let payload = uri.split(',').nth(1).unwrap();
        assert_eq!(STANDARD.decode(payload).unwrap(), STANDARD.decode(TINY_PNG_B64).unwrap());
    }

    #[test]
    fn write_image_bytes_rejects_missing_target_and_bad_input() {
        let dir = tempfile::tempdir().unwrap();
        // 不存在的目标（带合法扩展名）：NotFound，不许凭空造新图
        let missing = dir.path().join("gone.png");
        assert!(matches!(
            write_image_bytes(&missing, TINY_PNG_B64),
            Err(AppError::NotFound(_))
        ));
        // 没有扩展名的目标 / 非白名单扩展名 / 非法 base64 / 空字节
        let noext = dir.path().join("noext");
        fs::write(&noext, b"x").unwrap();
        assert!(matches!(write_image_bytes(&noext, TINY_PNG_B64), Err(AppError::InvalidArg(_))));
        let doc = dir.path().join("c.md");
        fs::write(&doc, "x").unwrap();
        let saved = save_pasted_image(&doc, TINY_PNG_B64, "png").unwrap();
        let target = Path::new(&saved.abs_path);
        assert!(matches!(
            write_image_bytes(target, "!!!!not-base64!!!"),
            Err(AppError::InvalidArg(_))
        ));
        // 空字节的 base64（合法编码但内容为空）必须拒绝
        assert!(matches!(write_image_bytes(target, ""), Err(AppError::InvalidArg(_))));
    }

    #[test]
    fn image_to_base64_maps_mime_and_rejects_bad_files() {
        let dir = tempfile::tempdir().unwrap();
        let svg = dir.path().join("icon.svg");
        fs::write(&svg, "<svg xmlns=\"http://www.w3.org/2000/svg\"/>").unwrap();
        let uri = image_to_base64(&svg).unwrap();
        assert!(uri.starts_with("data:image/svg+xml;base64,"));
        assert!(uri.split(',').nth(1).unwrap().len() > 8, "svg 内容应编出非空 base64");

        // 非白名单扩展名 / 没有扩展名 / 缺失文件
        let txt = dir.path().join("note.txt");
        fs::write(&txt, "x").unwrap();
        assert!(matches!(image_to_base64(&txt), Err(AppError::Unsupported(_))));
        let noext = dir.path().join("noext");
        fs::write(&noext, b"x").unwrap();
        assert!(matches!(image_to_base64(&noext), Err(AppError::InvalidArg(_))));
        let missing = dir.path().join("missing.png");
        assert!(matches!(image_to_base64(&missing), Err(AppError::NotFound(_))));
    }
}
