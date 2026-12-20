use crate::domain::model::Book;
use crate::infra::error::AppError;
use crate::infra::id::validate_id;
use crate::services::library_service::LibrarySession;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;

// 文档内容字数统计
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
pub struct ContentStats {
    pub word_count: u64,
    pub char_count: u64,
}

// 单文档统计
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DocumentStats {
    pub document_id: String,
    pub title: String,
    pub word_count: u64,
    pub char_count: u64,
}

// 目录统计（包含全部子目录与文档）
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DirectoryStats {
    pub directory_id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub word_count: u64,
    pub char_count: u64,
    pub document_count: u64,
}

// 书籍统计
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BookStats {
    pub book_id: String,
    pub name: String,
    pub word_count: u64,
    pub char_count: u64,
    pub document_count: u64,
    pub directory_count: u64,
    pub documents: Vec<DocumentStats>,
    pub directories: Vec<DirectoryStats>,
}

// 书架/分组统计
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ShelfStats {
    pub shelf_id: Option<String>,
    pub name: String,
    pub book_count: u64,
    pub directory_count: u64,
    pub document_count: u64,
    pub word_count: u64,
    pub char_count: u64,
}

// 文档库统计
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LibraryStats {
    pub book_count: u64,
    pub directory_count: u64,
    pub document_count: u64,
    pub word_count: u64,
    pub char_count: u64,
    pub shelves: Vec<ShelfStats>,
}

// 判断字符是否为 CJK 字符（中日韩文字逐个计词）
fn is_cjk_char(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x3040..=0x30FF
            | 0xAC00..=0xD7AF
    )
}

// 统计一段文本的字数与字符数
// word_count：CJK 字符逐个计数，连续字母数字记为一个词
// char_count：不含空白字符的全部 Unicode 字符数
pub fn count_text(text: &str) -> ContentStats {
    let mut word_count = 0u64;
    let mut char_count = 0u64;
    let mut in_word = false;
    for ch in text.chars() {
        if ch.is_whitespace() {
            in_word = false;
            continue;
        }
        char_count += 1;
        if is_cjk_char(ch) {
            word_count += 1;
            in_word = false;
        } else if ch.is_alphanumeric() {
            if !in_word {
                word_count += 1;
                in_word = true;
            }
        } else {
            in_word = false;
        }
    }
    ContentStats {
        word_count,
        char_count,
    }
}

// 统计 ProseMirror 文档内容字数（遍历文本节点）
pub fn count_content(content: &Value) -> ContentStats {
    let mut text = String::new();
    collect_text_nodes(content, &mut text);
    count_text(&text)
}

// 递归收集文本节点内容
fn collect_text_nodes(value: &Value, out: &mut String) {
    match value {
        Value::Object(map) => {
            // 仅文本节点计入字数，附件名称等属性不计数
            if map.get("type").and_then(Value::as_str) == Some("text") {
                if let Some(text) = map.get("text").and_then(Value::as_str) {
                    out.push_str(text);
                    out.push('\n');
                }
            }
            for child in map.values() {
                collect_text_nodes(child, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_text_nodes(item, out);
            }
        }
        _ => {}
    }
}

// 获取单个文档统计
pub fn document_stats(session: &mut LibrarySession, id: &str) -> Result<DocumentStats, AppError> {
    validate_id(id)?;
    let books = session.store.list_books()?;
    for book in books {
        let path = session.store.paths().document_file(&book.id, id)?;
        if path.exists() {
            let document = session.store.load_document(&book.id, id)?;
            let stats = count_content(&document.content);
            return Ok(DocumentStats {
                document_id: document.id,
                title: document.title,
                word_count: stats.word_count,
                char_count: stats.char_count,
            });
        }
    }
    Err(AppError::NotFound(format!("文档不存在：{id}")))
}

// 获取整本书籍统计（含各文档与各目录递归统计）
pub fn book_stats(session: &mut LibrarySession, book_id: &str) -> Result<BookStats, AppError> {
    let book = session.store.load_book(book_id)?;
    compute_book_stats(session, &book, true)
}

// 计算书籍统计（with_details 为 false 时不返回逐文档/逐目录明细以提升性能）
fn compute_book_stats(
    session: &mut LibrarySession,
    book: &Book,
    with_details: bool,
) -> Result<BookStats, AppError> {
    let directories = session.store.list_directories(&book.id)?;
    let documents = session.store.list_documents(&book.id)?;
    let parent_map: HashMap<String, Option<String>> = directories
        .iter()
        .map(|directory| (directory.id.clone(), directory.parent_id.clone()))
        .collect();
    let mut directory_totals: HashMap<String, (u64, u64, u64)> = directories
        .iter()
        .map(|directory| (directory.id.clone(), (0u64, 0u64, 0u64)))
        .collect();
    let mut total_words = 0u64;
    let mut total_chars = 0u64;
    let mut document_details = Vec::new();
    for document in &documents {
        let stats = count_content(&document.content);
        total_words += stats.word_count;
        total_chars += stats.char_count;
        // 向上累加到文档所在目录及全部祖先目录
        let mut current = document.directory_id.clone();
        while let Some(directory_id) = current {
            let Some(entry) = directory_totals.get_mut(&directory_id) else {
                break;
            };
            entry.0 += stats.word_count;
            entry.1 += stats.char_count;
            entry.2 += 1;
            current = parent_map.get(&directory_id).cloned().flatten();
        }
        if with_details {
            document_details.push(DocumentStats {
                document_id: document.id.clone(),
                title: document.title.clone(),
                word_count: stats.word_count,
                char_count: stats.char_count,
            });
        }
    }
    let directory_details = if with_details {
        directories
            .iter()
            .map(|directory| {
                let (word_count, char_count, document_count) = directory_totals
                    .get(&directory.id)
                    .copied()
                    .unwrap_or((0, 0, 0));
                DirectoryStats {
                    directory_id: directory.id.clone(),
                    name: directory.name.clone(),
                    parent_id: directory.parent_id.clone(),
                    word_count,
                    char_count,
                    document_count,
                }
            })
            .collect()
    } else {
        Vec::new()
    };
    Ok(BookStats {
        book_id: book.id.clone(),
        name: book.name.clone(),
        word_count: total_words,
        char_count: total_chars,
        document_count: documents.len() as u64,
        directory_count: directories.len() as u64,
        documents: document_details,
        directories: directory_details,
    })
}

// 获取文档库整体统计（含各书架与未上架分组）
pub fn library_stats(session: &mut LibrarySession) -> Result<LibraryStats, AppError> {
    let shelves = session.store.list_shelves()?;
    let books = session.store.list_books()?;
    let mut shelf_map: HashMap<Option<String>, ShelfStats> = HashMap::new();
    // 初始化全部显式书架
    for shelf in &shelves {
        shelf_map.insert(
            Some(shelf.id.clone()),
            ShelfStats {
                shelf_id: Some(shelf.id.clone()),
                name: shelf.name.clone(),
                book_count: 0,
                directory_count: 0,
                document_count: 0,
                word_count: 0,
                char_count: 0,
            },
        );
    }
    // 初始化未上架分组
    shelf_map.insert(
        None,
        ShelfStats {
            shelf_id: None,
            name: "未上架".to_string(),
            book_count: 0,
            directory_count: 0,
            document_count: 0,
            word_count: 0,
            char_count: 0,
        },
    );
    let mut total_books = 0u64;
    let mut total_dirs = 0u64;
    let mut total_docs = 0u64;
    let mut total_words = 0u64;
    let mut total_chars = 0u64;
    for book in &books {
        let stats = compute_book_stats(session, book, false)?;
        total_books += 1;
        total_dirs += stats.directory_count;
        total_docs += stats.document_count;
        total_words += stats.word_count;
        total_chars += stats.char_count;
        // 累计到所属书架或未上架分组
        let entry = shelf_map
            .entry(book.shelf_id.clone())
            .or_insert_with(|| ShelfStats {
                shelf_id: book.shelf_id.clone(),
                name: "未上架".to_string(),
                book_count: 0,
                directory_count: 0,
                document_count: 0,
                word_count: 0,
                char_count: 0,
            });
        entry.book_count += 1;
        entry.directory_count += stats.directory_count;
        entry.document_count += stats.document_count;
        entry.word_count += stats.word_count;
        entry.char_count += stats.char_count;
    }
    // 按书架排序输出显式书架，最后附带非空未上架分组
    let mut shelf_stats = Vec::new();
    for shelf in &shelves {
        if let Some(stats) = shelf_map.remove(&Some(shelf.id.clone())) {
            shelf_stats.push(stats);
        }
    }
    if let Some(unshelved) = shelf_map.remove(&None) {
        if unshelved.book_count > 0 || shelves.is_empty() {
            shelf_stats.push(unshelved);
        }
    }
    Ok(LibraryStats {
        book_count: total_books,
        directory_count: total_dirs,
        document_count: total_docs,
        word_count: total_words,
        char_count: total_chars,
        shelves: shelf_stats,
    })
}

// 获取指定书架统计（未上架书籍通过 library_stats 查看）
pub fn shelf_stats(session: &mut LibrarySession, shelf_id: &str) -> Result<ShelfStats, AppError> {
    let shelf = session.store.load_shelf(shelf_id)?;
    let books = session.store.list_books()?;
    let mut stats = ShelfStats {
        shelf_id: Some(shelf.id.clone()),
        name: shelf.name.clone(),
        book_count: 0,
        directory_count: 0,
        document_count: 0,
        word_count: 0,
        char_count: 0,
    };
    for book in books.iter().filter(|book| book.shelf_id.as_deref() == Some(shelf_id)) {
        let book_stats = compute_book_stats(session, book, false)?;
        stats.book_count += 1;
        stats.directory_count += book_stats.directory_count;
        stats.document_count += book_stats.document_count;
        stats.word_count += book_stats.word_count;
        stats.char_count += book_stats.char_count;
    }
    Ok(stats)
}
