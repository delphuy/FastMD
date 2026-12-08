//! EPUB 打包服务（功能组4-16）：纯函数零磁盘副作用。
//!
//! 分界线（AGENTS.md §2.3）：前端切好章节、收齐图片，本模块只负责生成
//! container/opf/nav/ncx 目录文件并打包成 zip 字节。OCF 铁则：`mimetype`
//! 必须是 zip 首个条目且不压缩（Stored），内容 `application/epub+zip`。

use std::io::{Cursor, Write};

use crate::error::{AppError, AppResult};
use crate::models::{EpubChapter, EpubImage, EpubPayload};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// 把 zip crate 的错误折进 AppError（统一走 Io 通道，前端按 code 分支）
fn zerr(e: zip::result::ZipError) -> AppError {
    AppError::Io(format!("EPUB 打包失败: {e}"))
}

/// 单个 zip 条目：指定压缩方式写入。mimetype 用 Stored，其余用 Deflated。
fn add_entry(
    w: &mut ZipWriter<Cursor<Vec<u8>>>,
    name: &str,
    bytes: &[u8],
    method: CompressionMethod,
) -> AppResult<()> {
    let opts = SimpleFileOptions::default().compression_method(method);
    w.start_file(name, opts).map_err(zerr)?;
    w.write_all(bytes)?;
    Ok(())
}

/// 文件名硬校验：只允许 OEBPS 内的平名（禁止路径分隔与 ..，防 zip-slip）
fn plain_name(label: &str, raw: &str) -> AppResult<()> {
    if raw.is_empty() || raw.contains(['/', '\\']) || raw.contains("..") {
        return Err(AppError::InvalidArg(format!(
            "EPUB {label}含非法路径成分: {raw}"
        )));
    }
    Ok(())
}

/// XML 文本转义（元素内容与属性值通用）
fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

/// XML 反转义（nav/ncx 章节标签从章节 <title> 提取时用；&amp; 最后还原避免双解）
fn xml_unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

/// 从章节 XHTML 的 <title> 提取章节名（前端骨架固定写入，作为 nav/ncx 标签）
fn extract_title(xhtml: &str) -> Option<String> {
    let start = xhtml.find("<title>")? + "<title>".len();
    let rest = &xhtml[start..];
    let end = rest.find("</title>")?;
    let raw = rest[..end].trim();
    if raw.is_empty() {
        None
    } else {
        Some(xml_unescape(raw))
    }
}

/// 章节显示标签：取 <title>，取不到退回文件名去扩展（语言中立，不写死中文序号）
fn chapter_label(ch: &EpubChapter) -> String {
    extract_title(&ch.xhtml).unwrap_or_else(|| {
        ch.file
            .strip_suffix(".xhtml")
            .unwrap_or(&ch.file)
            .to_string()
    })
}

/// Unix 秒 → UTC 年月日（Howard Hinnant civil_from_days 算法，免引 chrono）
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// 当前 UTC 时间戳，EPUB3 必需的 dcterms:modified 格式（2026-01-01T00:00:00Z）
fn iso_utc_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// META-INF/container.xml：根文件指针，指向 OEBPS/content.opf
const CONTAINER_XML: &str = concat!(
    "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n",
    "<container version=\"1.0\" xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\">\n",
    "  <rootfiles>\n",
    "    <rootfile full-path=\"OEBPS/content.opf\"",
    " media-type=\"application/oebps-package+xml\"/>\n",
    "  </rootfiles>\n",
    "</container>\n",
);

/// EPUB3 包文档：dc 元数据 + manifest（nav/ncx/章节/图片全量登记）+ spine
fn render_opf(payload: &EpubPayload, book_id: &str, modified: &str) -> String {
    let title = xml_escape(&payload.title);
    let language = xml_escape(&payload.language);
    let creator = if payload.author.is_empty() {
        String::new()
    } else {
        format!("    <dc:creator>{}</dc:creator>\n", xml_escape(&payload.author))
    };
    let mut manifest = String::new();
    manifest.push_str(
        "    <item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n",
    );
    manifest.push_str("    <item id=\"ncx\" href=\"toc.ncx\" media-type=\"application/x-dtbncx+xml\"/>\n");
    for (i, ch) in payload.chapters.iter().enumerate() {
        manifest.push_str(&format!(
            "    <item id=\"chap{}\" href=\"{}\" media-type=\"application/xhtml+xml\"/>\n",
            i + 1,
            xml_escape(&ch.file)
        ));
    }
    for (i, img) in payload.images.iter().enumerate() {
        manifest.push_str(&format!(
            "    <item id=\"img{}\" href=\"images/{}\" media-type=\"{}\"/>\n",
            i + 1,
            xml_escape(&img.name),
            xml_escape(&img.media_type)
        ));
    }
    let mut spine = String::new();
    for i in 1..=payload.chapters.len() {
        spine.push_str(&format!("    <itemref idref=\"chap{i}\"/>\n"));
    }
    format!(
        concat!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n",
            "<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\"",
            " unique-identifier=\"pub-id\">\n",
            "  <metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\">\n",
            "    <dc:identifier id=\"pub-id\">{book_id}</dc:identifier>\n",
            "    <dc:title>{title}</dc:title>\n",
            "{creator}    <dc:language>{language}</dc:language>\n",
            "    <meta property=\"dcterms:modified\">{modified}</meta>\n",
            "  </metadata>\n",
            "  <manifest>\n",
            "{manifest}  </manifest>\n",
            "  <spine toc=\"ncx\">\n",
            "{spine}  </spine>\n",
            "</package>\n",
        ),
        book_id = xml_escape(book_id),
        title = title,
        creator = creator,
        language = language,
        modified = modified,
        manifest = manifest,
        spine = spine,
    )
}

/// EPUB3 nav（目录页，properties="nav"）与 EPUB2 兼容 toc.ncx，一次渲染成对产出
fn render_nav_ncx(payload: &EpubPayload, book_id: &str) -> (String, String) {
    let title = xml_escape(&payload.title);
    let mut nav_list = String::new();
    let mut ncx_points = String::new();
    for (i, ch) in payload.chapters.iter().enumerate() {
        let n = i + 1;
        let label = xml_escape(&chapter_label(ch));
        let href = xml_escape(&ch.file);
        nav_list.push_str(&format!("      <li><a href=\"{href}\">{label}</a></li>\n"));
        ncx_points.push_str(&format!(
            concat!(
                "    <navPoint id=\"np{n}\" playOrder=\"{n}\">\n",
                "      <navLabel><text>{label}</text></navLabel>\n",
                "      <content src=\"{href}\"/>\n",
                "    </navPoint>\n",
            ),
            n = n,
            label = label,
            href = href,
        ));
    }
    let nav = format!(
        concat!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n",
            "<!DOCTYPE html>\n",
            "<html xmlns=\"http://www.w3.org/1999/xhtml\"",
            " xmlns:epub=\"http://www.idpf.org/2007/ops\">\n",
            "<head>\n  <title>{title}</title>\n  <meta charset=\"utf-8\"/>\n</head>\n",
            "<body>\n  <nav epub:type=\"toc\" id=\"toc\">\n",
            "    <h1>{title}</h1>\n    <ol>\n{list}    </ol>\n",
            "  </nav>\n</body>\n</html>\n",
        ),
        title = title,
        list = nav_list,
    );
    let ncx = format!(
        concat!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n",
            "<ncx xmlns=\"http://www.daisy.org/z3986/2005/ncx/\" version=\"2005-1\">\n",
            "  <head>\n    <meta name=\"dtb:uid\" content=\"{book_id}\"/>\n  </head>\n",
            "  <docTitle><text>{title}</text></docTitle>\n",
            "  <navMap>\n{points}  </navMap>\n</ncx>\n",
        ),
        book_id = xml_escape(book_id),
        title = title,
        points = ncx_points,
    );
    (nav, ncx)
}

/// base64 图片字节解码（前端已从磁盘资产/内联 data URI 收齐）
fn decode_image(img: &EpubImage) -> AppResult<Vec<u8>> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(img.data_base64.as_bytes())
        .map_err(|e| {
            AppError::Encoding(format!("EPUB 图片 {} base64 解码失败: {e}", img.name))
        })
}

/// 打包 EPUB：输入前端载荷，输出完整 .epub 字节流。
/// 零磁盘副作用——写盘由 export_epub 命令层完成（与 history_service 同构的分层）。
pub fn build_epub(payload: &EpubPayload) -> AppResult<Vec<u8>> {
    if payload.chapters.is_empty() {
        return Err(AppError::InvalidArg("EPUB 载荷没有章节".into()));
    }
    // 名字先全量校验再渲染，避免脏名进目录文件
    for ch in &payload.chapters {
        plain_name("章节文件名", &ch.file)?;
    }
    for img in &payload.images {
        plain_name("图片文件名", &img.name)?;
    }

    let book_id = format!("urn:uuid:{}", uuid::Uuid::new_v4());
    let modified = iso_utc_now();
    let opf = render_opf(payload, &book_id, &modified);
    let (nav, ncx) = render_nav_ncx(payload, &book_id);

    let mut w = ZipWriter::new(Cursor::new(Vec::new()));
    // ① OCF 铁则：mimetype 必须首个写入且不压缩
    add_entry(&mut w, "mimetype", b"application/epub+zip", CompressionMethod::Stored)?;
    // ② 容器指针 + EPUB3 双目录（nav 是 EPUB3 正典，ncx 兼容旧阅读器）
    add_entry(&mut w, "META-INF/container.xml", CONTAINER_XML.as_bytes(), CompressionMethod::Deflated)?;
    add_entry(&mut w, "OEBPS/content.opf", opf.as_bytes(), CompressionMethod::Deflated)?;
    add_entry(&mut w, "OEBPS/nav.xhtml", nav.as_bytes(), CompressionMethod::Deflated)?;
    add_entry(&mut w, "OEBPS/toc.ncx", ncx.as_bytes(), CompressionMethod::Deflated)?;
    // ③ 章节正文（前端定名 chap{NN}.xhtml）
    for ch in &payload.chapters {
        add_entry(
            &mut w,
            &format!("OEBPS/{}", ch.file),
            ch.xhtml.as_bytes(),
            CompressionMethod::Deflated,
        )?;
    }
    // ④ 内嵌图片
    for img in &payload.images {
        let data = decode_image(img)?;
        add_entry(
            &mut w,
            &format!("OEBPS/images/{}", img.name),
            &data,
            CompressionMethod::Deflated,
        )?;
    }
    Ok(w.finish().map_err(zerr)?.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn chapter_xhtml(title: &str, body: &str) -> String {
        format!(
            concat!(
                "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n",
                "<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\">\n",
                "<head><title>{title}</title></head><body>{body}</body>\n</html>\n",
            ),
            title = title,
            body = body,
        )
    }

    fn sample_payload() -> EpubPayload {
        use base64::Engine;
        EpubPayload {
            title: "测试书".into(),
            author: "作者".into(),
            language: "zh-CN".into(),
            chapters: vec![
                EpubChapter {
                    file: "chap01.xhtml".into(),
                    xhtml: chapter_xhtml("第一章", "<h1>第一章</h1><p>甲</p>"),
                },
                EpubChapter {
                    file: "chap02.xhtml".into(),
                    xhtml: chapter_xhtml("第二章", "<h1>第二章</h1><p>乙</p>"),
                },
            ],
            images: vec![EpubImage {
                name: "img0001.png".into(),
                media_type: "image/png".into(),
                data_base64: base64::engine::general_purpose::STANDARD.encode([1u8, 2, 3, 4]),
            }],
        }
    }

    fn built(payload: &EpubPayload) -> zip::ZipArchive<Cursor<Vec<u8>>> {
        let bytes = build_epub(payload).unwrap();
        zip::ZipArchive::new(Cursor::new(bytes)).unwrap()
    }

    fn entry_text<R: Read + std::io::Seek>(
        ar: &mut zip::ZipArchive<R>,
        name: &str,
    ) -> String {
        let mut s = String::new();
        ar.by_name(name).unwrap().read_to_string(&mut s).unwrap();
        s
    }

    /// OCF 铁则：mimetype 是首个 zip 条目，Stored 未压缩，内容精确
    #[test]
    fn mimetype_is_first_entry_and_stored() {
        let mut ar = built(&sample_payload());
        let mut f = ar.by_index(0).unwrap();
        assert_eq!(f.name(), "mimetype");
        assert_eq!(f.compression(), zip::CompressionMethod::Stored);
        let mut content = String::new();
        f.read_to_string(&mut content).unwrap();
        assert_eq!(content, "application/epub+zip");
    }

    /// 结构完备：两个章节 + 一张图时恰好 8 个条目，关键路径全在
    #[test]
    fn all_expected_entries_present() {
        let mut ar = built(&sample_payload());
        for name in [
            "mimetype",
            "META-INF/container.xml",
            "OEBPS/content.opf",
            "OEBPS/nav.xhtml",
            "OEBPS/toc.ncx",
            "OEBPS/chap01.xhtml",
            "OEBPS/chap02.xhtml",
            "OEBPS/images/img0001.png",
        ] {
            assert!(ar.by_name(name).is_ok(), "缺条目: {name}");
        }
        assert_eq!(ar.len(), 8);
    }

    /// OPF：dc 元数据、uuid 标识、manifest 全量登记、spine 与章节数一致
    #[test]
    fn opf_contains_metadata_manifest_and_spine() {
        let mut ar = built(&sample_payload());
        let opf = entry_text(&mut ar, "OEBPS/content.opf");
        assert!(opf.contains("<dc:title>测试书</dc:title>"));
        assert!(opf.contains("<dc:creator>作者</dc:creator>"));
        assert!(opf.contains("<dc:language>zh-CN</dc:language>"));
        assert!(opf.contains("urn:uuid:"));
        assert!(opf.contains("dcterms:modified"));
        assert!(opf.contains("href=\"chap01.xhtml\""));
        assert!(opf.contains("href=\"images/img0001.png\""));
        assert!(opf.contains("media-type=\"image/png\""));
        assert_eq!(opf.matches("<itemref").count(), 2);
    }

    /// 多章节零图片也能打包；nav/ncx 逐章列出且 uid 与 opf 同源
    #[test]
    fn multi_chapters_without_images_and_nav_listings() {
        let mut p = sample_payload();
        p.images.clear();
        p.chapters.push(EpubChapter {
            file: "chap03.xhtml".into(),
            xhtml: chapter_xhtml("第三章", "<h1>第三章</h1>"),
        });
        let mut ar = built(&p);
        // mimetype + container + opf + nav + ncx + 3 章
        assert_eq!(ar.len(), 8);
        let nav = entry_text(&mut ar, "OEBPS/nav.xhtml");
        for f in ["chap01.xhtml", "chap02.xhtml", "chap03.xhtml"] {
            assert!(nav.contains(&format!("href=\"{f}\"")));
        }
        assert!(nav.contains("第一章") && nav.contains("第三章"));
        let ncx = entry_text(&mut ar, "OEBPS/toc.ncx");
        assert!(ncx.contains("urn:uuid:"));
        assert_eq!(ncx.matches("<navPoint").count(), 3);
    }

    /// 图片字节无损往返：base64 进、原字节出
    #[test]
    fn image_bytes_roundtrip() {
        let mut ar = built(&sample_payload());
        let mut data = Vec::new();
        ar.by_name("OEBPS/images/img0001.png")
            .unwrap()
            .read_to_end(&mut data)
            .unwrap();
        assert_eq!(data, vec![1u8, 2, 3, 4]);
    }

    /// 载荷防御：空章节 InvalidArg、路径穿越 InvalidArg、坏 base64 Encoding
    #[test]
    fn rejects_invalid_payloads() {
        let mut p = sample_payload();
        p.chapters.clear();
        assert!(matches!(build_epub(&p), Err(AppError::InvalidArg(_))));

        let mut p = sample_payload();
        p.chapters[0].file = "../evil.xhtml".into();
        assert!(matches!(build_epub(&p), Err(AppError::InvalidArg(_))));

        let mut p = sample_payload();
        p.images[0].data_base64 = "!!!not-base64".into();
        assert!(matches!(build_epub(&p), Err(AppError::Encoding(_))));
    }
}
