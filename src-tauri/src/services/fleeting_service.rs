//! 闪念（功能清单#22「闪念」）：全局快速记录小卡片的存取与「归档进文档」。
//!
//! 数据面：整表存 `$DATA/fleeting-notes.json`（DATA 由 paths_service::app_data_dir
//! 解析：安装态 $APPCONFIG / 便携态 EXE 同级 fastmd-data），与文档无关，
//! 无需授权白名单（同 session/history 口径）。
//!
//! 追加面（编码安全红线）：`append_to_doc` 只在文件尾**追加**字节，已有内容全程
//! 不重写——GBK/UTF-16 文档的尾部绝不能被 UTF-8 字节毁掉。非 UTF-8 文档先把追加
//! 文本经 fs_service::encode_text 按原编码转码再落盘；目标编码无法表示的字符直接
//! 报 ENCODING_ERROR 拒绝（绝不静默替换成 `?` 破坏内容）。文件不存在则按 UTF-8
//! 新建。调用方（命令层）负责 ensure_allowed 授权检查。

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use tauri::AppHandle;

use crate::error::{AppError, AppResult};
use crate::models::FleetingNote;
use crate::services::fs_service;
use crate::services::paths_service;

const FLEETING_FILE: &str = "fleeting-notes.json";

fn log_warn(msg: String) {
    eprintln!("[fastmd][warn] {msg}");
}

fn notes_file(base: &Path) -> PathBuf {
    base.join(FLEETING_FILE)
}

/// 读整表；文件缺失或解析失败一律按空表处理（闪念是尽力而为数据，
/// 损坏不阻塞主流程，下次 save 全量覆盖即自愈）
fn load_at(base: &Path) -> Vec<FleetingNote> {
    let p = notes_file(base);
    if !p.exists() {
        return Vec::new();
    }
    match fs::read_to_string(&p) {
        Ok(raw) => match serde_json::from_str::<Vec<FleetingNote>>(&raw) {
            Ok(v) => v,
            Err(e) => {
                log_warn(format!("fleeting-notes.json 解析失败，按空表处理: {e}"));
                Vec::new()
            }
        },
        Err(e) => {
            log_warn(format!("fleeting-notes.json 读取失败，按空表处理: {e}"));
            Vec::new()
        }
    }
}

/// 写整表（全量覆盖语义：前端是唯一真相源，后端不合并不去重不排序）
fn save_at(base: &Path, notes: &[FleetingNote]) -> AppResult<()> {
    let json = serde_json::to_vec_pretty(notes)
        .map_err(|e| AppError::Internal(format!("闪念表序列化失败: {e}")))?;
    fs_service::write_atomic(&notes_file(base), &json)
}

/// 编码安全地向文档尾部追加一段闪念文本（详见模块注释的红线说明）。
/// 纯文件操作：授权检查（ensure_allowed）由命令层先行完成。
pub fn append_to_doc(doc: &Path, text: &str) -> AppResult<()> {
    // 文件不存在：按 UTF-8 新建（不存在的文件没有「原编码」可保）
    if !doc.exists() {
        fs_service::write_atomic(doc, text.as_bytes())?;
        return Ok(());
    }
    let bytes = fs::read(doc).map_err(|e| AppError::Io(format!("读取文档失败: {e}")))?;
    // 空文件：直接补 UTF-8 字节即可（无已有内容可衔接，也无需探测）
    if bytes.is_empty() {
        append_bytes(doc, text.as_bytes())?;
        return Ok(());
    }
    let det = fs_service::detect_text(&bytes);
    // 分隔符：已有内容非空且不以换行结尾时先补一个 `\n`，
    // 避免闪念文本粘在原文最后一行后面
    let need_sep = !det.content.is_empty() && !det.content.ends_with('\n');
    let mut s = String::new();
    if need_sep {
        s.push('\n');
    }
    s.push_str(text);
    let payload = if det.is_utf8 {
        // UTF-8 文档：追加文本本身即是 UTF-8 字节，原样落盘
        s.into_bytes()
    } else {
        // 其他编码（GBK/UTF-16 等）：按原编码转码追加段；
        // 出现无法表示的字符时 encode_text 报错拒绝，绝不静默替换
        fs_service::encode_text(&s, &det.encoding, false)?
    };
    append_bytes(doc, &payload)
}

/// 以追加模式写文件尾：操作系统保证 append 模式只在文件末尾写入，
/// 已有字节（含 GBK 尾部、BOM）全程不被触碰
fn append_bytes(doc: &Path, payload: &[u8]) -> AppResult<()> {
    let mut f = fs::OpenOptions::new()
        .append(true)
        .open(doc)
        .map_err(|e| AppError::Io(format!("打开文档用于追加失败: {e}")))?;
    f.write_all(payload)
        .map_err(|e| AppError::Io(format!("写入追加内容失败: {e}")))?;
    Ok(())
}

// ---------- AppHandle 壳（命令层调用；存储位置同 session/history：应用数据目录） ----------

pub fn list(app: &AppHandle) -> AppResult<Vec<FleetingNote>> {
    Ok(load_at(&paths_service::app_data_dir(app)?))
}

pub fn save(app: &AppHandle, notes: Vec<FleetingNote>) -> AppResult<()> {
    save_at(&paths_service::app_data_dir(app)?, &notes)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 覆盖口径：整表读写往返；损坏 JSON 回退空表；追加对缺失文件按 UTF-8 新建；
    /// 分隔符仅在需要时补一个 `\n`；GBK 文档追加后编码与内容均完好；
    /// GBK 无法表示的字符报 ENCODING_ERROR 且原文件字节不被破坏。
    fn note(id: &str, text: &str, ms: i64) -> FleetingNote {
        FleetingNote {
            id: id.into(),
            text: text.into(),
            created_at_ms: ms,
            archived_to: None,
        }
    }

    #[test]
    fn save_load_roundtrip_and_missing_is_empty() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        assert!(load_at(base).is_empty(), "缺失文件按空表处理");

        let notes = vec![note("a", "第一条", 1000), note("b", "第二条\n多行", 2000)];
        save_at(base, &notes).unwrap();
        let back = load_at(base);
        assert_eq!(back.len(), 2);
        assert_eq!(back[0].id, "a");
        assert_eq!(back[1].text, "第二条\n多行");
        assert_eq!(back[0].created_at_ms, 1000);
        assert!(back[0].archived_to.is_none());

        // 全量覆盖语义：只存一条后旧数据彻底消失
        save_at(base, &[note("c", "唯一", 3000)]).unwrap();
        let back = load_at(base);
        assert_eq!(back.len(), 1);
        assert_eq!(back[0].id, "c");
    }

    #[test]
    fn corrupt_json_falls_back_to_empty() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        fs::write(notes_file(base), "{ 不是合法 JSON").unwrap();
        assert!(load_at(base).is_empty(), "损坏 JSON 回退空表，不 panic");
    }

    #[test]
    fn append_missing_file_creates_utf8_doc() {
        let tmp = tempfile::tempdir().unwrap();
        let doc = tmp.path().join("新思路.md");
        append_to_doc(&doc, "想到一个好点子").unwrap();
        assert!(doc.exists(), "追加会创建缺失的文档");
        let det = fs_service::read_text(&doc).unwrap();
        assert_eq!(det.content, "想到一个好点子");
        assert!(det.is_utf8, "新建文档按 UTF-8 写入");
    }

    #[test]
    fn append_adds_separator_only_when_needed() {
        let tmp = tempfile::tempdir().unwrap();
        let doc = tmp.path().join("a.md");

        // 已有内容无换行结尾：先补 `\n` 再追加
        fs::write(&doc, "最后一行没有换行").unwrap();
        append_to_doc(&doc, "闪念内容").unwrap();
        assert_eq!(fs_service::read_text(&doc).unwrap().content, "最后一行没有换行\n闪念内容");

        // 已有内容以换行结尾：不重复补分隔符
        fs::write(&doc, "已有换行\n").unwrap();
        append_to_doc(&doc, "闪念内容").unwrap();
        assert_eq!(fs_service::read_text(&doc).unwrap().content, "已有换行\n闪念内容");

        // 空文件：直接落文本，不加多余分隔符
        fs::write(&doc, "").unwrap();
        append_to_doc(&doc, "闪念内容").unwrap();
        assert_eq!(fs_service::read_text(&doc).unwrap().content, "闪念内容");
    }

    #[test]
    fn append_gbk_doc_keeps_encoding_and_content() {
        let tmp = tempfile::tempdir().unwrap();
        let doc = tmp.path().join("gbk笔记.md");
        // 造一个 GBK 编码的既有文档（复用保存管线同一转码器）
        let gbk_bytes = fs_service::encode_text("中文原文没有结尾换行", "gbk", false).unwrap();
        fs::write(&doc, &gbk_bytes).unwrap();

        append_to_doc(&doc, "闪念归档进来了").unwrap();

        let det = fs_service::read_text(&doc).unwrap();
        assert_eq!(det.content, "中文原文没有结尾换行\n闪念归档进来了", "GBK 文档追加后内容衔接正确");
        assert!(!det.is_utf8, "追加后文档仍是 GBK，未被 UTF-8 字节破坏");
        assert!(!det.had_decode_errors, "追加段按原编码落盘，读回无损");
    }

    #[test]
    fn append_unmappable_char_rejected_without_touching_file() {
        let tmp = tempfile::tempdir().unwrap();
        let doc = tmp.path().join("gbk笔记.md");
        let gbk_bytes = fs_service::encode_text("中文原文", "gbk", false).unwrap();
        fs::write(&doc, &gbk_bytes).unwrap();
        let before = fs::read(&doc).unwrap();

        // 😀（U+1F600）在 GBK 中无法表示：必须报 ENCODING_ERROR 拒绝
        let err = append_to_doc(&doc, "坏字符 😀").unwrap_err();
        assert_eq!(err.code(), "ENCODING_ERROR");
        assert_eq!(
            fs::read(&doc).unwrap(),
            before,
            "被拒绝的追加不得改动原文件任何字节"
        );
    }
}
