use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::AppHandle;

use crate::error::{AppError, AppResult};
use crate::models::{DocVersionContent, DocVersionMeta};
use crate::services::fs_service;
use crate::services::settings_service;

const HISTORY_DIR: &str = "history";
const INDEX_FILE: &str = "index.json";
// 索引的读、修改和提交是一个事务，同一进程内的历史操作统一串行。
static HISTORY_LOCK: Mutex<()> = Mutex::new(());

fn log_warn(msg: String) {
    eprintln!("[fastmd][warn] {msg}");
}

/// FNV-1a 64 位哈希（手写，零新依赖）：文档路径 → 16 位十六进制目录名。
/// 确定性、文件名安全；个人文档量级下 64 位碰撞概率可忽略。
/// 取哈希而非原文目录：用户路径可能含非法文件名字符（`:` `?` 等）且过长
fn path_hash(path: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in path.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// 快照内容文件名：`<id>.txt`（id 为毫秒时间戳字符串；快照可能来自任意文本文档，扩展名只作容器）
fn snapshot_file(id: &str) -> String {
    format!("{id}.txt")
}

fn doc_dir(base: &Path, hash: &str) -> PathBuf {
    base.join(hash)
}

fn index_path(dir: &Path) -> PathBuf {
    dir.join(INDEX_FILE)
}

/// 读 index.json；目录/文件不存在或解析失败一律按空表处理
/// （历史是尽力而为，损坏不阻塞保存主流程，下次保存会重写覆盖）
fn load_index(dir: &Path) -> Vec<DocVersionMeta> {
    let p = index_path(dir);
    if !p.exists() {
        return Vec::new();
    }
    match fs::read_to_string(&p) {
        Ok(raw) => match serde_json::from_str::<Vec<DocVersionMeta>>(&raw) {
            Ok(v) => v,
            Err(e) => {
                log_warn(format!("history index.json 解析失败，按空索引处理: {e}"));
                Vec::new()
            }
        },
        Err(e) => {
            log_warn(format!("history index.json 读取失败，按空索引处理: {e}"));
            Vec::new()
        }
    }
}

fn save_index(dir: &Path, index: &[DocVersionMeta]) -> AppResult<()> {
    let json = serde_json::to_vec_pretty(index)
        .map_err(|e| AppError::Internal(format!("版本索引序列化失败: {e}")))?;
    fs_service::write_atomic(&index_path(dir), &json)
}

/// 写操作遇到损坏或无法读取的索引时拒绝覆盖，保留现场供恢复。
fn load_index_for_update(dir: &Path) -> AppResult<Vec<DocVersionMeta>> {
    match fs::read_to_string(index_path(dir)) {
        Ok(raw) => serde_json::from_str(&raw)
            .map_err(|e| AppError::Encoding(format!("版本索引损坏，已保留原文件: {e}"))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

/// 超上限淘汰：新版在前排序，从最旧端找**未锁定**条目淘汰，直到不超上限；
/// 剩下的全部锁定时不再硬删（锁定优先于上限，坑12）
fn evict_oldest(mut index: Vec<DocVersionMeta>, max: usize) -> (Vec<DocVersionMeta>, Vec<String>) {
    index.sort_by_key(|m| std::cmp::Reverse(m.saved_at_ms));
    let mut evicted: Vec<String> = Vec::new();
    while index.len() > max {
        match index.iter().rposition(|m| !m.locked) {
            Some(pos) => {
                evicted.push(index.remove(pos).id);
            }
            None => break,
        }
    }
    (index, evicted)
}

/// 删除快照内容文件：失败只告警不报错（index.json 是唯一真相源，孤儿文件无害）
fn remove_snapshot(dir: &Path, id: &str) {
    let p = dir.join(snapshot_file(id));
    if p.exists() {
        if let Err(e) = fs::remove_file(&p) {
            log_warn(format!("历史快照文件删除失败: {e}"));
        }
    }
}

// ---------- 纯逻辑核心（目录由调用方给：单测用 tempdir，命令层给 app_config_dir） ----------

fn list_at(base: &Path, hash: &str) -> Vec<DocVersionMeta> {
    let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut index = load_index(&doc_dir(base, hash));
    index.sort_by_key(|m| std::cmp::Reverse(m.saved_at_ms));
    index
}

fn get_at(base: &Path, hash: &str, id: &str) -> AppResult<DocVersionContent> {
    let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = doc_dir(base, hash);
    let index = load_index(&dir);
    let meta = index
        .iter()
        .find(|m| m.id == id)
        .ok_or_else(|| AppError::NotFound(format!("版本不存在: {id}")))?;
    let content = fs::read_to_string(dir.join(snapshot_file(id)))
        .map_err(|e| AppError::Io(format!("读取快照内容失败: {e}")))?;
    Ok(DocVersionContent {
        meta: meta.clone(),
        content,
    })
}

/// 留存一版：写快照文件 → 更新索引 → 按上限淘汰。
/// now_ms 由调用方注入（单测可定格时钟）；同毫秒碰撞时 id +1 递增到空闲槽
fn save_at(
    base: &Path,
    hash: &str,
    content: &str,
    now_ms: i64,
    max: usize,
) -> AppResult<DocVersionMeta> {
    let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = doc_dir(base, hash);
    fs::create_dir_all(&dir)?;
    let index = load_index_for_update(&dir)?;
    let mut id = now_ms;
    while index.iter().any(|m| m.id == id.to_string())
        || dir.join(snapshot_file(&id.to_string())).exists()
    {
        id += 1;
    }
    let meta = DocVersionMeta {
        id: id.to_string(),
        saved_at_ms: id,
        char_count: content.chars().count() as u32,
        locked: false,
    };
    fs_service::write_atomic(&dir.join(snapshot_file(&meta.id)), content.as_bytes())?;
    let mut index = index;
    index.push(meta.clone());
    let (kept, evicted) = evict_oldest(index, max);
    save_index(&dir, &kept)?;
    for eid in &evicted {
        remove_snapshot(&dir, eid);
    }
    Ok(meta)
}

fn delete_at(base: &Path, hash: &str, id: &str) -> AppResult<()> {
    let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = doc_dir(base, hash);
    let index = load_index_for_update(&dir)?;
    if !index.iter().any(|m| m.id == id) {
        return Err(AppError::NotFound(format!("版本不存在: {id}")));
    }
    let kept: Vec<DocVersionMeta> = index.into_iter().filter(|m| m.id != id).collect();
    save_index(&dir, &kept)?;
    remove_snapshot(&dir, id);
    Ok(())
}

fn prune_at(base: &Path, hash: &str, max: usize) -> AppResult<()> {
    let _guard = HISTORY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = doc_dir(base, hash);
    let (kept, evicted) = evict_oldest(load_index_for_update(&dir)?, max);
    save_index(&dir, &kept)?;
    for eid in &evicted {
        remove_snapshot(&dir, eid);
    }
    Ok(())
}

// ---------- AppHandle 壳（命令层调用；存储策略同 session.json：应用内部数据目录，无需授权白名单） ----------

fn history_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = crate::services::paths_service::app_data_dir(app)?.join(HISTORY_DIR);
    Ok(dir)
}

/// 每文档版本上限：读当前设置并夹进 5~200（settings_service::save 已夹过，
/// 这里兜底防手改配置文件后未经过 save 的场景）
fn max_per_doc(app: &AppHandle) -> usize {
    settings_service::load(app)
        .map(|s| s.version_history_max_per_doc.clamp(5, 200) as usize)
        .unwrap_or(30)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn list(app: &AppHandle, doc_path: &str) -> AppResult<Vec<DocVersionMeta>> {
    Ok(list_at(&history_dir(app)?, &path_hash(doc_path)))
}

pub fn get(app: &AppHandle, doc_path: &str, id: &str) -> AppResult<DocVersionContent> {
    get_at(&history_dir(app)?, &path_hash(doc_path), id)
}

pub fn save(app: &AppHandle, doc_path: &str, content: &str) -> AppResult<DocVersionMeta> {
    save_at(
        &history_dir(app)?,
        &path_hash(doc_path),
        content,
        now_ms(),
        max_per_doc(app),
    )
}

pub fn delete(app: &AppHandle, doc_path: &str, id: &str) -> AppResult<()> {
    delete_at(&history_dir(app)?, &path_hash(doc_path), id)
}

pub fn prune(app: &AppHandle, doc_path: &str) -> AppResult<()> {
    prune_at(&history_dir(app)?, &path_hash(doc_path), max_per_doc(app))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 并发写入保留全部版本() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().to_path_buf();
        let handles: Vec<_> = (0..16)
            .map(|i| {
                let base = base.clone();
                std::thread::spawn(move || {
                    save_at(&base, "same", &format!("版本{i}"), 1000, 30).unwrap()
                })
            })
            .collect();
        for handle in handles {
            handle.join().unwrap();
        }
        assert_eq!(list_at(&base, "same").len(), 16, "并发留档不得丢版本");
    }

    #[test]
    fn 索引损坏时拒绝覆盖() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = doc_dir(tmp.path(), "broken");
        fs::create_dir_all(&dir).unwrap();
        fs::write(index_path(&dir), "损坏的索引").unwrap();
        assert!(save_at(tmp.path(), "broken", "内容", 1000, 30).is_err());
        assert_eq!(fs::read_to_string(index_path(&dir)).unwrap(), "损坏的索引");
    }

    /// 覆盖口径：index.json 新版在前；淘汰只吃最旧未锁定；同毫秒碰撞 +1；
    /// 删除不存在的版本报 NOT_FOUND；char_count 按字符数（中文 1 字算 1）
    #[test]
    fn path_hash_is_stable_and_filename_safe() {
        let a = path_hash("D:\\资料\\笔记.md");
        let b = path_hash("D:\\资料\\笔记.md");
        assert_eq!(a, b, "同路径哈希必须稳定");
        assert_eq!(a.len(), 16);
        assert!(
            a.chars().all(|c| c.is_ascii_hexdigit()),
            "只产生十六进制字符"
        );
        assert_ne!(path_hash("D:\\a.md"), path_hash("D:\\b.md"));
        // 前缀文档不串档：D:\work 不能撞上 D:\workshop
        assert_ne!(path_hash("D:\\work"), path_hash("D:\\workshop"));
    }

    #[test]
    fn save_list_get_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let h = path_hash("D:\\doc\\a.md");

        let m1 = save_at(base, &h, "第一版", 1000, 30).unwrap();
        let m2 = save_at(base, &h, "第二版", 2000, 30).unwrap();
        assert_eq!(m1.id, "1000");
        assert_eq!(m2.id, "2000");
        assert_eq!(m2.char_count, 3, "中文按字符数计");

        let list = list_at(base, &h);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "2000", "新版在前");

        let v = get_at(base, &h, "1000").unwrap();
        assert_eq!(v.content, "第一版");
        assert_eq!(v.meta.id, "1000");

        // 快照文件与索引都真实落盘
        assert!(doc_dir(base, &h).join(snapshot_file("1000")).exists());
        assert!(index_path(&doc_dir(base, &h)).exists());
    }

    #[test]
    fn empty_doc_has_no_versions() {
        let tmp = tempfile::tempdir().unwrap();
        let list = list_at(tmp.path(), &path_hash("不存在的.md"));
        assert!(list.is_empty());
    }

    #[test]
    fn same_millisecond_ids_do_not_collide() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let h = path_hash("a.md");
        let m1 = save_at(base, &h, "x", 5000, 30).unwrap();
        let m2 = save_at(base, &h, "y", 5000, 30).unwrap();
        assert_ne!(m1.id, m2.id);
        assert_eq!(m2.id, "5001", "同毫秒碰撞时 +1 递增");
        assert_eq!(list_at(base, &h).len(), 2);
        // 两版内容都可读回
        assert_eq!(get_at(base, &h, &m1.id).unwrap().content, "x");
        assert_eq!(get_at(base, &h, &m2.id).unwrap().content, "y");
    }

    #[test]
    fn eviction_obeys_max_and_lock() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let h = path_hash("a.md");
        for i in 0..5 {
            save_at(base, &h, &format!("v{i}"), 1000 + i, 3).unwrap();
        }
        let list = list_at(base, &h);
        assert_eq!(list.len(), 3, "超上限时最旧两版被淘汰");
        assert_eq!(list[0].id, "1004");
        assert_eq!(list[2].id, "1002");
        assert!(
            !doc_dir(base, &h).join(snapshot_file("1000")).exists(),
            "被淘汰版本的内容文件一并删除"
        );

        // 锁定优先于上限：锁住的版本即使在淘汰窗口内也保留
        let dir = doc_dir(base, &h);
        let mut index = load_index(&dir);
        index[2].locked = true; // 当前最旧的一版上锁
        save_index(&dir, &index).unwrap();
        save_at(base, &h, "更多", 9000, 3).unwrap();
        let list = list_at(base, &h);
        assert_eq!(list.len(), 3);
        assert!(
            list.iter().any(|m| m.locked),
            "锁定的最旧版本在淘汰后仍在列表中"
        );
    }

    #[test]
    fn delete_removes_version_and_missing_reports_not_found() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let h = path_hash("a.md");
        save_at(base, &h, "一", 1000, 30).unwrap();
        save_at(base, &h, "二", 2000, 30).unwrap();

        delete_at(base, &h, "1000").unwrap();
        let list = list_at(base, &h);
        assert_eq!(list.len(), 1);
        assert!(!doc_dir(base, &h).join(snapshot_file("1000")).exists());

        let err = delete_at(base, &h, "1000").unwrap_err();
        assert_eq!(err.code(), "NOT_FOUND");
        let err2 = get_at(base, &h, "9999").unwrap_err();
        assert_eq!(err2.code(), "NOT_FOUND");
    }

    #[test]
    fn prune_at_applies_cap_directly() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let h = path_hash("a.md");
        for i in 0..6 {
            save_at(base, &h, "c", 1000 + i * 100, 30).unwrap();
        }
        // 设置里把上限调小后由命令层显式调用：不经过 save_at 的场景
        prune_at(base, &h, 4).unwrap();
        assert_eq!(list_at(base, &h).len(), 4);
    }
}
