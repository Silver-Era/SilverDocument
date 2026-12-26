use crate::domain::model::{AssetMeta, Book, Directory, Document, Note};
use crate::infra::error::AppError;
use crate::storage::file_store::FileStore;
use crate::storage::index::{IndexStore, INDEX_SCHEMA_VERSION};
use serde_json::json;
use tempfile::tempdir;

// 构造带哈希占位内容的文档
fn document_with_asset(book_id: &str, directory_id: Option<String>, hash: &str) -> Document {
    let mut document = Document::new(book_id, directory_id, "带附件文档", 0).expect("构造文档失败");
    document.content = json!({
        "type": "doc",
        "content": [
            { "type": "assetAttachment", "attrs": { "hash": hash, "name": "sample.bin" } },
            {
                "type": "paragraph",
                "content": [
                    { "type": "text", "text": "正文" },
                    { "type": "assetAttachment", "attrs": { "hash": hash } },
                    { "type": "assetAttachment", "attrs": { "hash": "invalid" } }
                ]
            }
        ]
    });
    document
}

// 创建已初始化文档库的文件存储
fn initialized_store() -> (tempfile::TempDir, FileStore) {
    let dir = tempdir().expect("创建临时目录失败");
    let store = FileStore::new(dir.path());
    store.create_library("索引测试库").expect("创建文档库失败");
    (dir, store)
}

// 断言错误码
fn assert_error_code<T>(result: Result<T, AppError>, expected_code: &str) {
    match result {
        Ok(_) => panic!("预期错误 {expected_code}，但操作成功"),
        Err(err) => assert_eq!(err.code(), expected_code, "错误详情：{err}"),
    }
}

#[test]
fn new_index_has_no_current_library_until_rebuilt() {
    let index = IndexStore::open_in_memory().expect("打开内存索引失败");
    assert!(!index.is_current_for("any").expect("读取索引状态失败"));
    assert!(index.meta_get("missing").expect("读取元数据失败").is_none());
}

#[test]
fn meta_roundtrip_in_memory() {
    let index = IndexStore::open_in_memory().expect("打开内存索引失败");
    assert!(index.meta_get("sample").expect("读取元数据失败").is_none());
    index.meta_set("sample", "value").expect("写入元数据失败");
    assert_eq!(
        index.meta_get("sample").expect("读取元数据失败"),
        Some("value".to_string())
    );
    index.meta_set("sample", "next").expect("覆盖元数据失败");
    assert_eq!(
        index.meta_get("sample").expect("读取元数据失败"),
        Some("next".to_string())
    );
}

#[test]
fn open_creates_parent_directory_and_persists_data() {
    let dir = tempdir().expect("创建临时目录失败");
    let db_path = dir.path().join("nested").join("index.db");
    {
        let index = IndexStore::open(&db_path).expect("打开磁盘索引失败");
        index.meta_set("k", "v").expect("写入元数据失败");
    }
    assert!(db_path.exists());
    let reopened = IndexStore::open(&db_path).expect("重新打开索引失败");
    assert_eq!(
        reopened.meta_get("k").expect("读取元数据失败"),
        Some("v".to_string())
    );
}

#[test]
fn rebuild_from_files_populates_tables_and_metadata() {
    let (_dir, store) = initialized_store();
    let hash = "b".repeat(64);
    let asset = AssetMeta::new(&hash, 2048, "application/octet-stream", "sample.bin", "bin")
        .expect("构造附件失败");
    store.save_asset_meta(&asset).expect("保存附件元数据失败");

    let book = Book::new("根书籍", 0).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");
    let directory = Directory::new(&book.id, None, "第一卷", 0).expect("构造目录失败");
    store.save_directory(&directory).expect("保存目录失败");
    let child_directory = Directory::new(&book.id, Some(directory.id.clone()), "第一章", 0)
        .expect("构造子目录失败");
    store
        .save_directory(&child_directory)
        .expect("保存子目录失败");

    let document =
        document_with_asset(&book.id, Some(directory.id.clone()), &hash);
    store.save_document(&document).expect("保存文档失败");
    let root_document = Document::new(&book.id, None, "根文档", 1).expect("构造文档失败");
    store.save_document(&root_document).expect("保存文档失败");
    let note = Note::new("一则小记").expect("构造小记失败");
    store.save_note(&note).expect("保存小记失败");

    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    let stats = index.rebuild_from_files(&store).expect("重建索引失败");

    assert_eq!(stats.book_count, 1);
    assert_eq!(stats.directory_count, 2);
    assert_eq!(stats.document_count, 2);
    assert_eq!(stats.note_count, 1);
    assert_eq!(stats.asset_count, 1);
    assert_eq!(index.book_count().expect("统计书籍失败"), 1);
    assert_eq!(index.directory_count().expect("统计目录失败"), 2);
    assert_eq!(index.document_count().expect("统计文档失败"), 2);
    assert_eq!(index.note_count().expect("统计小记失败"), 1);
    assert_eq!(index.asset_count().expect("统计附件失败"), 1);
    assert!(index.is_current_for(&stats.library_id).expect("检查索引状态失败"));
    assert_eq!(
        index
            .directory_book_id(&directory.id)
            .expect("查询目录所属书籍失败"),
        Some(book.id.clone())
    );
    assert_eq!(
        index
            .document_asset_hashes(&document.id)
            .expect("查询附件引用失败"),
        vec![hash.clone()]
    );
    assert_eq!(
        index.document_ids_by_asset(&hash).expect("查询文档失败"),
        vec![document.id.clone()]
    );
}

#[test]
fn rebuild_from_files_removes_stale_rows() {
    let (_dir, store) = initialized_store();
    let book = Book::new("书", 0).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");
    let document = Document::new(&book.id, None, "文档", 0).expect("构造文档失败");
    store.save_document(&document).expect("保存文档失败");
    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    index.rebuild_from_files(&store).expect("首次重建失败");
    assert_eq!(index.document_count().expect("统计文档失败"), 1);

    store
        .delete_document(&book.id, &document.id)
        .expect("删除文档失败");
    let stats = index.rebuild_from_files(&store).expect("再次重建失败");
    assert_eq!(stats.document_count, 0);
    assert_eq!(index.document_count().expect("统计文档失败"), 0);
}

#[test]
fn remove_book_cascades_directories_documents_and_asset_references() {
    let (_dir, store) = initialized_store();
    let hash = "c".repeat(64);
    let book = Book::new("书", 0).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");
    let directory = Directory::new(&book.id, None, "目录", 0).expect("构造目录失败");
    store.save_directory(&directory).expect("保存目录失败");
    let document = document_with_asset(&book.id, Some(directory.id.clone()), &hash);
    store.save_document(&document).expect("保存文档失败");

    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    index.upsert_book(&book).expect("写入书籍索引失败");
    index
        .upsert_directory(&directory)
        .expect("写入目录索引失败");
    index
        .upsert_document(&document)
        .expect("写入文档索引失败");
    assert_eq!(index.document_count().expect("统计文档失败"), 1);
    assert_eq!(index.directory_count().expect("统计目录失败"), 1);

    index.remove_book(&book.id).expect("删除书籍索引失败");
    assert_eq!(index.book_count().expect("统计书籍失败"), 0);
    assert_eq!(index.directory_count().expect("统计目录失败"), 0);
    assert_eq!(index.document_count().expect("统计文档失败"), 0);
    assert!(index
        .document_asset_hashes(&document.id)
        .expect("查询附件引用失败")
        .is_empty());
}

#[test]
fn upsert_and_remove_directory_updates_index() {
    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    let directory = Directory::new("book-id", None, "目录", 0).expect("构造目录失败");
    index
        .upsert_directory(&directory)
        .expect("写入目录索引失败");
    assert_eq!(index.directory_count().expect("统计目录失败"), 1);
    assert_eq!(
        index
            .directory_book_id(&directory.id)
            .expect("查询目录书籍失败"),
        Some("book-id".to_string())
    );
    index
        .remove_directory(&directory.id)
        .expect("删除目录索引失败");
    assert_eq!(index.directory_count().expect("统计目录失败"), 0);
    assert_eq!(
        index
            .directory_book_id(&directory.id)
            .expect("查询目录书籍失败"),
        None
    );
}

#[test]
fn upsert_document_replaces_previous_asset_references() {
    let (_dir, store) = initialized_store();
    let book = Book::new("书", 0).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");
    let first_hash = "d".repeat(64);
    let second_hash = "e".repeat(64);
    let mut document = document_with_asset(&book.id, None, &first_hash);

    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    index
        .upsert_document(&document)
        .expect("写入文档索引失败");
    assert_eq!(
        index
            .document_asset_hashes(&document.id)
            .expect("查询附件引用失败"),
        vec![first_hash]
    );

    document.content = json!({
        "type": "doc",
        "content": [
            { "type": "assetAttachment", "attrs": { "hash": second_hash } }
        ]
    });
    index
        .upsert_document(&document)
        .expect("覆盖文档索引失败");
    assert_eq!(
        index
            .document_asset_hashes(&document.id)
            .expect("查询附件引用失败"),
        vec![second_hash]
    );
}

#[test]
fn upsert_and_remove_note_updates_index() {
    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    let note = Note::new("小记").expect("构造小记失败");
    index.upsert_note(&note).expect("写入小记索引失败");
    assert_eq!(index.note_count().expect("统计小记失败"), 1);
    index.remove_note(&note.id).expect("删除小记索引失败");
    assert_eq!(index.note_count().expect("统计小记失败"), 0);
}

#[test]
fn upsert_and_remove_asset_updates_index() {
    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    let hash = "f".repeat(64);
    let asset = AssetMeta::new(&hash, 10, "text/plain", "a.txt", "txt").expect("构造附件失败");
    index.upsert_asset(&asset).expect("写入附件索引失败");
    assert_eq!(index.asset_count().expect("统计附件失败"), 1);
    index.remove_asset(&hash).expect("删除附件索引失败");
    assert_eq!(index.asset_count().expect("统计附件失败"), 0);
}

#[test]
fn is_current_for_rejects_mismatched_library_or_version() {
    let (_dir, store) = initialized_store();
    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    let stats = index.rebuild_from_files(&store).expect("重建索引失败");
    assert!(index.is_current_for(&stats.library_id).expect("检查索引状态失败"));
    assert!(!index.is_current_for("other-library").expect("检查索引状态失败"));

    index
        .meta_set("index_schema_version", &(INDEX_SCHEMA_VERSION + 1).to_string())
        .expect("写入元数据失败");
    assert!(!index.is_current_for(&stats.library_id).expect("检查索引状态失败"));
}

#[test]
fn open_upgrades_legacy_index_without_shelf_columns() {
    let dir = tempdir().expect("创建临时目录失败");
    let db_path = dir.path().join("index.db");
    {
        let conn = rusqlite::Connection::open(&db_path).expect("创建旧索引失败");
        conn.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             INSERT INTO meta (key, value) VALUES ('index_schema_version', '3');
             CREATE TABLE books (
                 id TEXT PRIMARY KEY,
                 name TEXT NOT NULL,
                 sort_order INTEGER NOT NULL,
                 description TEXT NOT NULL DEFAULT '',
                 created_at TEXT NOT NULL,
                 updated_at TEXT NOT NULL
             );
             CREATE TABLE documents (
                 id TEXT PRIMARY KEY,
                 book_id TEXT NOT NULL,
                 directory_id TEXT,
                 title TEXT NOT NULL,
                 content_text TEXT NOT NULL DEFAULT '',
                 sort_order INTEGER NOT NULL DEFAULT 0,
                 created_at TEXT NOT NULL,
                 updated_at TEXT NOT NULL
             );
             CREATE TABLE notes (
                 id TEXT PRIMARY KEY,
                 title TEXT NOT NULL,
                 content_text TEXT NOT NULL DEFAULT '',
                 created_at TEXT NOT NULL,
                 updated_at TEXT NOT NULL
             );",
        )
        .expect("写入旧索引结构失败");
    }

    let mut index = IndexStore::open(&db_path).expect("升级旧索引失败");
    // 旧索引升级后等待从文件重建
    assert!(!index.is_current_for("any").expect("检查索引状态失败"));
    assert_eq!(index.shelf_count().expect("统计书架失败"), 0);
    let book = Book::new("新书", 0).expect("构造书籍失败");
    index.upsert_book(&book).expect("写入带书架字段的书籍失败");
}

#[test]
fn remove_missing_entities_are_noop() {
    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    index.remove_book("missing").expect("删除不存在书籍应成功");
    index.remove_directory("missing").expect("删除不存在目录应成功");
    index.remove_document("missing").expect("删除不存在文档应成功");
    index.remove_note("missing").expect("删除不存在小记应成功");
    index.remove_asset("missing").expect("删除不存在附件应成功");
}

#[test]
fn search_matches_books_directories_documents_notes_and_escapes_wildcards() {
    let (_dir, store) = initialized_store();
    let book = Book::new("Rust 指南", 0).expect("构造书籍失败");
    store.save_book(&book).expect("保存书籍失败");
    let mut directory = Directory::new(&book.id, None, "编辑器目录", 0).expect("构造目录失败");
    directory.description = "收录 ProseMirror 相关章节".to_string();
    store.save_directory(&directory).expect("保存目录失败");
    let mut document = Document::new(&book.id, Some(directory.id.clone()), "学习笔记", 0)
        .expect("构造文档失败");
    document.content = json!({
        "type": "doc",
        "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "关于编辑器内核的笔记" }] }
        ]
    });
    store.save_document(&document).expect("保存文档失败");
    let mut note = Note::new("灵感").expect("构造小记失败");
    note.content = json!({
        "type": "doc",
        "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "白银纪事检索测试" }] }
        ]
    });
    store.save_note(&note).expect("保存小记失败");

    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    index.rebuild_from_files(&store).expect("重建索引失败");

    let book_hits = index.search("Rust", 10).expect("检索书籍失败");
    assert_eq!(book_hits.len(), 1);
    assert_eq!(book_hits[0].kind, "book");
    assert_eq!(book_hits[0].id, book.id);

    let dir_hits = index.search("ProseMirror", 10).expect("检索目录失败");
    assert_eq!(dir_hits.len(), 1);
    assert_eq!(dir_hits[0].kind, "directory");
    assert_eq!(dir_hits[0].id, directory.id);
    assert_eq!(dir_hits[0].book_id.as_deref(), Some(book.id.as_str()));

    let doc_hits = index.search("编辑器内核", 10).expect("检索文档失败");
    assert_eq!(doc_hits.len(), 1);
    assert_eq!(doc_hits[0].kind, "document");
    assert_eq!(doc_hits[0].id, document.id);

    let note_hits = index.search("检索测试", 10).expect("检索小记失败");
    assert_eq!(note_hits.len(), 1);
    assert_eq!(note_hits[0].kind, "note");
    assert_eq!(note_hits[0].id, note.id);

    // LIKE 通配符应被转义，不会匹配全部记录
    let wildcard_hits = index.search("%", 10).expect("检索通配符失败");
    assert!(wildcard_hits.is_empty());
}

#[test]
fn indexed_documents_store_stats_and_hypertext_flags() {
    let mut index = IndexStore::open_in_memory().expect("打开内存索引失败");
    let book = Book::new("索引统计书", 0).expect("构造书籍失败");
    let directory = Directory::new(&book.id, None, "目录", 0).expect("构造目录失败");
    let mut rich = Document::new(&book.id, Some(directory.id.clone()), "富文本文档", 1)
        .expect("构造文档失败");
    rich.content = json!({
        "type": "doc",
        "content": [
            {
                "type": "paragraph",
                "content": [{ "type": "text", "text": "你好 world" }]
            },
            { "type": "gallery", "attrs": { "images": [] } }
        ]
    });
    let plain = Document::new(&book.id, None, "纯文本文档", 0).expect("构造文档失败");
    index
        .upsert_document(&rich)
        .expect("写入富文本索引失败");
    index
        .upsert_document(&plain)
        .expect("写入纯文本索引失败");

    let rows = index
        .list_indexed_documents(&book.id)
        .expect("查询文档索引失败");
    assert_eq!(rows.len(), 2);
    // 按排序值升序：纯文本文档在前
    assert_eq!(rows[0].id, plain.id);
    assert_eq!(rows[1].id, rich.id);
    let rich_row = &rows[1];
    assert_eq!(rich_row.directory_id.as_deref(), Some(directory.id.as_str()));
    assert_eq!(rich_row.title, "富文本文档");
    // 你好=2 词 + world=1 词；字符数 2+5=7
    assert_eq!(rich_row.word_count, 3);
    assert_eq!(rich_row.char_count, 7);
    assert!(rich_row.is_hypertext);
    let plain_row = &rows[0];
    assert_eq!(plain_row.word_count, 0);
    assert_eq!(plain_row.char_count, 0);
    assert!(!plain_row.is_hypertext);
}

#[test]
fn open_invalid_path_returns_database_error() {
    let dir = tempdir().expect("创建临时目录失败");
    // 将目录本身作为数据库文件路径应失败
    let result = IndexStore::open(dir.path());
    assert_error_code(result, "database");
}
