use super::atomic::{read_json, write_json_atomic};
use crate::domain::model::{AssetMeta, Book, Document, Library, Note};
use crate::domain::validation::validate_hash;
use crate::infra::error::AppError;
use crate::infra::id::{new_id, validate_id};
use crate::storage::file_store::FileStore;
use serde_json::json;
use tempfile::tempdir;

// 创建临时文档库存储
fn temp_store() -> (tempfile::TempDir, FileStore) {
    let dir = tempdir().expect("创建临时目录失败");
    let store = FileStore::new(dir.path());
    (dir, store)
}

// 创建已初始化的临时文档库
fn initialized_store() -> (tempfile::TempDir, FileStore) {
    let (dir, store) = temp_store();
    store.create_library("测试文档库").expect("创建文档库失败");
    (dir, store)
}

// 断言错误类型匹配
fn assert_error_code<T>(result: Result<T, AppError>, expected_code: &str) {
    match result {
        Ok(_) => panic!("预期错误 {expected_code}，但操作成功"),
        Err(err) => assert_eq!(err.code(), expected_code, "错误详情：{err}"),
    }
}

#[test]
fn create_library_persists_metadata_and_layout() {
    let (dir, store) = temp_store();
    let library = store.create_library("  我的文档库  ").expect("创建文档库失败");

    // 名称应被规范化并写入磁盘
    assert_eq!(library.name, "我的文档库");
    assert_eq!(library.schema_version, 1);
    assert!(!library.id.is_empty());
    let loaded = store.open_library().expect("读取文档库失败");
    assert_eq!(loaded, library);
    // 目录骨架应齐备
    assert!(dir.path().join("library.json").is_file());
    assert!(dir.path().join("books").is_dir());
    assert!(dir.path().join("notes").is_dir());
    assert!(dir.path().join("assets").is_dir());
}

#[test]
fn create_library_rejects_existing_library() {
    let (_dir, store) = initialized_store();
    let result = store.create_library("另一个文档库");
    assert_error_code(result, "conflict");
}

#[test]
fn open_missing_library_returns_io_error() {
    let (_dir, store) = temp_store();
    assert_error_code(store.open_library(), "io");
}

#[test]
fn write_json_atomic_overwrites_existing_file() {
    let (dir, _store) = temp_store();
    let path = dir.path().join("value.json");
    write_json_atomic(&path, &json!({ "value": 1 })).expect("首次写入失败");
    write_json_atomic(&path, &json!({ "value": 2 })).expect("覆盖写入失败");

    let loaded: serde_json::Value = read_json(&path).expect("读取失败");
    assert_eq!(loaded, json!({ "value": 2 }));
}

#[test]
fn save_and_load_book_roundtrip() {
    let (_dir, store) = initialized_store();
    let book = Book::new(None, "第一卷", 1).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");

    let loaded = store.load_book(&book.id).expect("读取书籍失败");
    assert_eq!(loaded, book);
    assert_eq!(loaded.name, "第一卷");
}

#[test]
fn list_books_sorts_by_sort_order_and_id() {
    let (_dir, store) = initialized_store();
    let second = Book::new(None, "第二本", 2).expect("构造书籍失败");
    let first = Book::new(None, "第一本", 1).expect("构造书籍失败");
    store.save_book(&second).expect("保存书籍失败");
    store.save_book(&first).expect("保存书籍失败");

    let books = store.list_books().expect("列出书籍失败");
    assert_eq!(books.len(), 2);
    assert_eq!(books[0].name, "第一本");
    assert_eq!(books[1].name, "第二本");
}

#[test]
fn list_books_returns_empty_when_books_dir_missing() {
    let (_dir, store) = temp_store();
    let books = store.list_books().expect("列出书籍失败");
    assert!(books.is_empty());
}

#[test]
fn paths_reject_invalid_ids() {
    let (_dir, store) = temp_store();
    assert_error_code(store.paths().book_file("../escape"), "invalid_id");
    assert_error_code(store.paths().note_file("a/b"), "invalid_id");
    assert_error_code(store.paths().document_file("book", ""), "invalid_id");
}

#[test]
fn new_ids_are_unique_and_valid() {
    let ids: Vec<String> = (0..64).map(|_| new_id()).collect();
    for id in &ids {
        validate_id(id).expect("生成的 ID 应合法");
    }
    // 时间有序 UUIDv7 应保持唯一
    let mut unique = ids.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), ids.len());
}

#[test]
fn save_and_load_document_roundtrip() {
    let (_dir, store) = initialized_store();
    let book = Book::new(None, "技术书", 0).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");
    let mut document = Document::new(&book.id, None, "  第一篇  ").expect("构造文档失败");
    document.content = json!({
        "type": "doc",
        "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "正文" }] }]
    });
    store.save_document(&document).expect("保存文档失败");

    let loaded = store
        .load_document(&book.id, &document.id)
        .expect("读取文档失败");
    assert_eq!(loaded, document);
    assert_eq!(loaded.title, "第一篇");
}

#[test]
fn new_document_defaults_empty_title_and_content() {
    let document = Document::new("book-id", None, "   ").expect("构造文档失败");
    assert_eq!(document.title, "未命名文档");
    assert_eq!(document.content["type"], "doc");
}

#[test]
fn save_document_rejects_invalid_content() {
    let (_dir, store) = initialized_store();
    let mut document = Document::new("book-id", None, "标题").expect("构造文档失败");
    document.content = json!({ "type": "paragraph" });
    assert_error_code(store.save_document(&document), "validation");
}

#[test]
fn save_document_rejects_non_array_content_children() {
    let (_dir, store) = initialized_store();
    let mut document = Document::new("book-id", None, "标题").expect("构造文档失败");
    document.content = json!({ "type": "doc", "content": "bad" });
    assert_error_code(store.save_document(&document), "validation");
}

#[test]
fn list_documents_returns_saved_documents_sorted() {
    let (_dir, store) = initialized_store();
    let book = Book::new(None, "技术书", 0).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");
    let first = Document::new(&book.id, None, "一").expect("构造文档失败");
    let second = Document::new(&book.id, None, "二").expect("构造文档失败");
    store.save_document(&second).expect("保存文档失败");
    store.save_document(&first).expect("保存文档失败");

    let documents = store.list_documents(&book.id).expect("列出文档失败");
    assert_eq!(documents.len(), 2);
    assert_eq!(documents[0].id, first.id);
    assert_eq!(documents[1].id, second.id);
}

#[test]
fn delete_document_removes_file_and_missing_returns_not_found() {
    let (_dir, store) = initialized_store();
    let book = Book::new(None, "技术书", 0).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");
    let document = Document::new(&book.id, None, "待删除").expect("构造文档失败");
    store.save_document(&document).expect("保存文档失败");
    store
        .delete_document(&book.id, &document.id)
        .expect("删除文档失败");

    assert_error_code(store.delete_document(&book.id, &document.id), "not_found");
}

#[test]
fn save_and_load_note_roundtrip() {
    let (_dir, store) = initialized_store();
    let note = Note::new("  灵感  ").expect("构造小记失败");
    store.save_note(&note).expect("保存小记失败");

    let loaded = store.load_note(&note.id).expect("读取小记失败");
    assert_eq!(loaded, note);
    assert_eq!(loaded.title, "灵感");
    assert!(loaded.tags.is_empty());
}

#[test]
fn list_notes_and_delete_note() {
    let (_dir, store) = initialized_store();
    let first = Note::new("一").expect("构造小记失败");
    let second = Note::new("二").expect("构造小记失败");
    store.save_note(&second).expect("保存小记失败");
    store.save_note(&first).expect("保存小记失败");

    let notes = store.list_notes().expect("列出小记失败");
    assert_eq!(notes.len(), 2);
    store.delete_note(&first.id).expect("删除小记失败");
    let remaining = store.list_notes().expect("列出小记失败");
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, second.id);
    assert_error_code(store.delete_note(&first.id), "not_found");
}

#[test]
fn load_library_with_newer_schema_version_is_rejected() {
    let (dir, store) = initialized_store();
    let mut library = store.open_library().expect("读取文档库失败");
    library.schema_version = 99;
    let path = dir.path().join("library.json");
    std::fs::write(&path, serde_json::to_string(&library).unwrap()).expect("写入测试数据失败");

    assert_error_code(store.open_library(), "unsupported_version");
}

#[test]
fn save_and_load_asset_meta_roundtrip() {
    let (_dir, store) = initialized_store();
    let hash = "a".repeat(64);
    let meta = AssetMeta::new(&hash, 1024, "audio/mpeg", "sound.mp3", "MP3")
        .expect("构造附件元数据失败");
    assert_eq!(meta.ext, "mp3");
    store.save_asset_meta(&meta).expect("保存附件元数据失败");

    let loaded = store.load_asset_meta(&hash).expect("读取附件元数据失败");
    assert_eq!(loaded, meta);
}

#[test]
fn asset_validation_rejects_bad_hash_and_extension() {
    let hash = "a".repeat(64);
    assert_error_code(
        AssetMeta::new("short", 1, "text/plain", "a.txt", "txt"),
        "validation",
    );
    assert_error_code(
        AssetMeta::new(&hash, 1, "text/plain", "a.txt", "../txt"),
        "validation",
    );
    assert!(validate_hash(&hash).is_ok());
}

#[test]
fn book_or_document_names_reject_control_characters() {
    let result = Book::new(None, "坏\u{0007}名字", 0);
    assert_error_code(result, "validation");

    let result = Library::new("   ");
    assert_error_code(result, "validation");
}
