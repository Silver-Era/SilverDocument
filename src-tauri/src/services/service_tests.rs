use crate::domain::model::{AssetMeta, Document, Note};
use crate::infra::error::AppError;
use crate::services::library_service::{self, AppState, LibraryInfo, LibrarySession};
use crate::services::{
    asset_service, book_service, document_service, note_service, search_service,
};
use serde_json::json;
use std::fs;
use std::path::Path;
use tempfile::tempdir;

// 创建带临时配置文件的 AppState
fn temp_state() -> (tempfile::TempDir, AppState) {
    let dir = tempdir().expect("创建临时目录失败");
    let recent_file = dir.path().join("config").join("recent_libraries.json");
    (dir, AppState::new(recent_file))
}

// 在临时目录下创建测试文档库并设为当前会话
fn create_library_in(dir: &Path, state: &AppState) -> LibraryInfo {
    let library_root = dir.join("library");
    let root_text = library_root.to_string_lossy().into_owned();
    library_service::create_library(state, &root_text, "测试文档库").expect("创建文档库失败")
}

// 断言错误码
fn assert_error_code<T>(result: Result<T, AppError>, expected_code: &str) {
    match result {
        Ok(_) => panic!("预期错误 {expected_code}，但操作成功"),
        Err(err) => assert_eq!(err.code(), expected_code, "错误详情：{err}"),
    }
}

#[test]
fn create_library_sets_current_session_and_recent_entry() {
    let (dir, state) = temp_state();
    let info = create_library_in(dir.path(), &state);

    assert_eq!(info.library.name, "测试文档库");
    assert!(Path::new(&info.root).join("library.json").is_file());
    assert_eq!(
        library_service::current_library(&state)
            .expect("读取当前库失败")
            .expect("当前库应存在"),
        info
    );
    let recent = library_service::recent_libraries(&state).expect("读取最近列表失败");
    assert_eq!(recent.len(), 1);
    assert_eq!(recent[0].root, info.root);
    assert!(state.recent_file().exists());
}

#[test]
fn library_session_lock_prevents_concurrent_open() {
    let (dir, state) = temp_state();
    let info = create_library_in(dir.path(), &state);
    let root_path = Path::new(&info.root);

    // 当前会话仍持有锁时，另一个会话打开同库应冲突
    assert_error_code(LibrarySession::open(root_path), "conflict");
    // 关闭会话释放锁后应可重新打开
    library_service::close_library(&state).expect("关闭会话失败");
    let reopened = LibrarySession::open(root_path).expect("关闭后重新打开失败");
    drop(reopened);
}

#[test]
fn open_library_restores_session_and_recent_order() {
    let (dir, state) = temp_state();
    let first_root = dir.path().join("first");
    let second_root = dir.path().join("second");
    let first_text = first_root.to_string_lossy().into_owned();
    let second_text = second_root.to_string_lossy().into_owned();
    library_service::create_library(&state, &first_text, "第一库").expect("创建第一库失败");
    library_service::close_library(&state).expect("关闭第一库失败");
    library_service::create_library(&state, &second_text, "第二库").expect("创建第二库失败");

    let reopened = library_service::open_library(&state, &first_text).expect("重新打开第一库失败");
    assert_eq!(reopened.library.name, "第一库");
    assert_eq!(
        library_service::current_library(&state)
            .expect("读取当前库失败")
            .expect("当前库应存在")
            .library
            .name,
        "第一库"
    );
    let recent = library_service::recent_libraries(&state).expect("读取最近列表失败");
    assert_eq!(recent.len(), 2);
    assert_eq!(recent[0].root, first_text);
    assert_eq!(recent[1].root, second_text);

    library_service::close_library(&state).expect("关闭失败");
    assert!(library_service::current_library(&state)
        .expect("读取当前库失败")
        .is_none());
    assert_error_code(state.with_session(|_| Ok(())), "conflict");
}

#[test]
fn open_library_rebuilds_missing_index_from_files() {
    let (dir, state) = temp_state();
    let info = create_library_in(dir.path(), &state);
    state
        .with_session(|session| book_service::create_book(session, None, "持久书籍"))
        .expect("创建书籍失败");
    library_service::close_library(&state).expect("关闭失败");

    // 删除索引文件模拟索引丢失
    let db_path = Path::new(&info.root).join("index.db");
    let _ = fs::remove_file(&db_path);
    let _ = fs::remove_file(db_path.with_extension("db-wal"));
    let _ = fs::remove_file(db_path.with_extension("db-shm"));
    assert!(!db_path.exists());

    library_service::open_library(&state, &info.root).expect("重新打开失败");
    let tree = state
        .with_session(book_service::book_tree)
        .expect("读取书籍树失败");
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].book.name, "持久书籍");
    let current = state
        .with_session(|session| session.index.is_current_for(&session.library.id))
        .expect("检查索引状态失败");
    assert!(current);
}

#[test]
fn book_tree_supports_unlimited_nesting() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    state
        .with_session(|session| {
            let root = book_service::create_book(session, None, "根")?;
            let child = book_service::create_book(session, Some(root.id.clone()), "子")?;
            let grandchild = book_service::create_book(session, Some(child.id.clone()), "孙")?;
            let great_grandchild =
                book_service::create_book(session, Some(grandchild.id.clone()), "曾孙")?;
            assert_eq!(great_grandchild.parent_id.as_deref(), Some(grandchild.id.as_str()));
            Ok(())
        })
        .expect("创建嵌套书籍失败");

    let tree = state
        .with_session(book_service::book_tree)
        .expect("读取书籍树失败");
    assert_eq!(tree.len(), 1);
    assert_eq!(tree[0].children[0].book.name, "子");
    assert_eq!(tree[0].children[0].children[0].book.name, "孙");
    assert_eq!(
        tree[0].children[0].children[0].children[0].book.name,
        "曾孙"
    );
}

#[test]
fn move_book_rejects_cycles_and_allows_valid_move() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_a, book_b) = state
        .with_session(|session| {
            let a = book_service::create_book(session, None, "甲")?;
            let b = book_service::create_book(session, Some(a.id.clone()), "乙")?;
            Ok((a, b))
        })
        .expect("创建书籍失败");

    let move_self = state.with_session(|session| {
        book_service::move_book(session, &book_a.id, Some(book_a.id.clone()), Some(0))
    });
    assert_error_code(move_self, "validation");

    let move_to_child = state.with_session(|session| {
        book_service::move_book(session, &book_a.id, Some(book_b.id.clone()), Some(0))
    });
    assert_error_code(move_to_child, "validation");

    let moved = state
        .with_session(|session| book_service::move_book(session, &book_b.id, None, Some(7)))
        .expect("移动书籍失败");
    assert_eq!(moved.parent_id, None);
    assert_eq!(moved.sort_order, 7);
    let tree = state
        .with_session(book_service::book_tree)
        .expect("读取书籍树失败");
    assert_eq!(tree.len(), 2);
    assert_eq!(tree[0].book.id, book_a.id);
    assert_eq!(tree[1].book.id, book_b.id);

    // 未指定排序值时追加到目标同级末尾
    let moved_auto = state
        .with_session(|session| {
            book_service::move_book(session, &book_b.id, Some(book_a.id.clone()), None)
        })
        .expect("自动排序移动失败");
    assert_eq!(moved_auto.parent_id, Some(book_a.id.clone()));
    assert_eq!(moved_auto.sort_order, 0);
}

#[test]
fn update_book_validates_name_and_updates_description() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let book = state
        .with_session(|session| book_service::create_book(session, None, "原名"))
        .expect("创建书籍失败");
    let updated = state
        .with_session(|session| {
            book_service::update_book(
                session,
                &book.id,
                Some("  新名  ".to_string()),
                Some("  简介  ".to_string()),
            )
        })
        .expect("更新书籍失败");
    assert_eq!(updated.name, "新名");
    assert_eq!(updated.description, "简介");

    let empty_name = state.with_session(|session| {
        book_service::update_book(session, &book.id, Some("   ".to_string()), None)
    });
    assert_error_code(empty_name, "validation");
}

#[test]
fn delete_book_removes_descendants_and_index_rows() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (root_id, child_id) = state
        .with_session(|session| {
            let root = book_service::create_book(session, None, "根")?;
            let child = book_service::create_book(session, Some(root.id.clone()), "子")?;
            document_service::create_document(session, &root.id, None, "根文档")?;
            document_service::create_document(session, &child.id, None, "子文档")?;
            Ok((root.id, child.id))
        })
        .expect("准备数据失败");

    state
        .with_session(|session| book_service::delete_book(session, &root_id))
        .expect("删除书籍失败");
    let tree = state
        .with_session(book_service::book_tree)
        .expect("读取书籍树失败");
    assert!(tree.is_empty());
    let (books, documents) = state
        .with_session(|session| {
            Ok((
                session.index.book_count()?,
                session.index.document_count()?,
            ))
        })
        .expect("统计索引失败");
    assert_eq!(books, 0);
    assert_eq!(documents, 0);
    assert!(!state
        .with_session(|session| {
            Ok(session
                .store
                .paths()
                .book_dir(&child_id)
                .expect("计算路径失败")
                .exists())
        })
        .expect("检查目录失败"));
}

#[test]
fn document_lifecycle_syncs_index_and_files() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let book = state
        .with_session(|session| book_service::create_book(session, None, "书"))
        .expect("创建书籍失败");
    let document: Document = state
        .with_session(|session| {
            document_service::create_document(session, &book.id, None, "初稿")
        })
        .expect("创建文档失败");
    assert_eq!(document.book_id, book.id);

    let saved = state
        .with_session(|session| {
            document_service::save_document(
                session,
                &document.id,
                Some("  定稿  ".to_string()),
                json!({
                    "type": "doc",
                    "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "正文" }] }]
                }),
            )
        })
        .expect("保存文档失败");
    assert_eq!(saved.title, "定稿");
    assert_eq!(saved.content["content"][0]["content"][0]["text"], "正文");

    let loaded = state
        .with_session(|session| document_service::load_document(session, &document.id))
        .expect("读取文档失败");
    assert_eq!(loaded, saved);
    let indexed = state
        .with_session(|session| {
            Ok((
                session.index.document_count()?,
                session.index.document_book_id(&document.id)?,
            ))
        })
        .expect("读取索引失败");
    assert_eq!(indexed, (1, Some(book.id.clone())));
    let summaries = state
        .with_session(|session| document_service::list_documents(session, &book.id))
        .expect("列出文档失败");
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0].title, "定稿");
    assert_eq!(summaries[0].book_id, book.id);

    state
        .with_session(|session| document_service::delete_document(session, &document.id))
        .expect("删除文档失败");
    assert_error_code(
        state.with_session(|session| document_service::load_document(session, &document.id)),
        "not_found",
    );
    let count = state
        .with_session(|session| session.index.document_count())
        .expect("统计文档失败");
    assert_eq!(count, 0);
}

#[test]
fn move_document_updates_file_location_and_index() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (source_book, target_book, document) = state
        .with_session(|session| {
            let source = book_service::create_book(session, None, "源书籍")?;
            let target = book_service::create_book(session, None, "目标书籍")?;
            let document = document_service::create_document(session, &source.id, None, "迁移文档")?;
            Ok((source, target, document))
        })
        .expect("准备数据失败");

    let moved = state
        .with_session(|session| {
            document_service::move_document(session, &document.id, &target_book.id, None)
        })
        .expect("移动文档失败");
    assert_eq!(moved.book_id, target_book.id);
    assert_eq!(moved.id, document.id);

    let source_docs = state
        .with_session(|session| document_service::list_documents(session, &source_book.id))
        .expect("列出源书籍文档失败");
    assert!(source_docs.is_empty());
    let target_docs = state
        .with_session(|session| document_service::list_documents(session, &target_book.id))
        .expect("列出目标书籍文档失败");
    assert_eq!(target_docs.len(), 1);
    assert_eq!(target_docs[0].id, document.id);
    let indexed_book = state
        .with_session(|session| session.index.document_book_id(&document.id))
        .expect("查询文档索引失败");
    assert_eq!(indexed_book, Some(target_book.id.clone()));

    let loaded = state
        .with_session(|session| document_service::load_document(session, &document.id))
        .expect("读取移动后文档失败");
    assert_eq!(loaded.book_id, target_book.id);

    let missing_target = state.with_session(|session| {
        document_service::move_document(session, &document.id, "missing-book", None)
    });
    assert_error_code(missing_target, "io");
}

#[test]
fn save_document_rejects_invalid_content_and_keeps_original() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let book = state
        .with_session(|session| book_service::create_book(session, None, "书"))
        .expect("创建书籍失败");
    let document = state
        .with_session(|session| document_service::create_document(session, &book.id, None, "文档"))
        .expect("创建文档失败");
    let original_content = document.content.clone();

    let invalid = state.with_session(|session| {
        document_service::save_document(session, &document.id, None, json!({ "type": "text" }))
    });
    assert_error_code(invalid, "validation");
    let loaded = state
        .with_session(|session| document_service::load_document(session, &document.id))
        .expect("读取文档失败");
    assert_eq!(loaded.content, original_content);
}

#[test]
fn note_lifecycle_syncs_index_and_summaries() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let note: Note = state
        .with_session(|session| note_service::create_note(session, "灵感"))
        .expect("创建小记失败");

    let summaries = state
        .with_session(note_service::list_notes)
        .expect("列出小记失败");
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0].id, note.id);
    assert_eq!(summaries[0].title, "灵感");

    let saved = state
        .with_session(|session| {
            note_service::save_note(
                session,
                &note.id,
                Some("新标题".to_string()),
                json!({ "type": "doc", "content": [] }),
            )
        })
        .expect("保存小记失败");
    assert_eq!(saved.title, "新标题");
    assert_eq!(saved.content["content"], json!([]));

    let loaded = state
        .with_session(|session| note_service::load_note(session, &note.id))
        .expect("加载小记失败");
    assert_eq!(loaded, saved);
    let indexed = state
        .with_session(|session| session.index.note_count())
        .expect("统计小记失败");
    assert_eq!(indexed, 1);

    state
        .with_session(|session| note_service::delete_note(session, &note.id))
        .expect("删除小记失败");
    assert!(state
        .with_session(note_service::list_notes)
        .expect("列出小记失败")
        .is_empty());
}

#[test]
fn asset_import_copies_deduplicates_and_indexes() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let source_dir = dir.path().join("source");
    fs::create_dir_all(&source_dir).expect("创建源目录失败");
    let first_source = source_dir.join("甲.txt");
    let duplicate_source = source_dir.join("乙.txt");
    let other_source = source_dir.join("丙.bin");
    fs::write(&first_source, "相同内容").expect("写入源文件失败");
    fs::write(&duplicate_source, "相同内容").expect("写入源文件失败");
    fs::write(&other_source, [1u8, 2, 3, 4]).expect("写入源文件失败");

    let first = state
        .with_session(|session| {
            asset_service::import_asset(session, &first_source.to_string_lossy())
        })
        .expect("导入附件失败");
    let expected_hash = blake3::hash("相同内容".as_bytes()).to_hex().to_string();
    assert_eq!(first.hash, expected_hash);
    assert_eq!(first.original_name, "甲.txt");
    assert_eq!(first.ext, "txt");
    assert_eq!(first.size, "相同内容".len() as u64);
    assert_eq!(first.mime, "text/plain");

    let duplicate = state
        .with_session(|session| {
            asset_service::import_asset(session, &duplicate_source.to_string_lossy())
        })
        .expect("导入重复附件失败");
    assert_eq!(duplicate, first);

    let other = state
        .with_session(|session| {
            asset_service::import_asset(session, &other_source.to_string_lossy())
        })
        .expect("导入其他附件失败");
    assert_ne!(other.hash, first.hash);
    assert_eq!(other.ext, "bin");

    let (asset_count, blob_path, bytes_result) = state
        .with_session(|session| {
            let blob_path = asset_service::asset_blob_path(session, &first.hash)?;
            let info = asset_service::asset_info(session, &first.hash)?;
            assert_eq!(info, first);
            let bytes_result = asset_service::asset_bytes(session, &first.hash)?;
            Ok((session.index.asset_count()?, blob_path, bytes_result))
        })
        .expect("查询附件失败");
    assert_eq!(asset_count, 2);
    assert!(Path::new(&blob_path).is_file());
    assert_eq!(fs::read(&blob_path).expect("读取附件失败"), "相同内容".as_bytes());
    assert_eq!(bytes_result.0, "text/plain");
    assert_eq!(bytes_result.1, "相同内容".as_bytes());
    assert_error_code(
        state.with_session(|session| asset_service::asset_bytes(session, &"0".repeat(64))),
        "io",
    );
}

#[test]
fn document_with_attachment_records_index_reference() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let source = dir.path().join("源码.rs");
    fs::write(&source, "fn main() {}").expect("写入源文件失败");
    let book = state
        .with_session(|session| book_service::create_book(session, None, "书"))
        .expect("创建书籍失败");
    let document = state
        .with_session(|session| document_service::create_document(session, &book.id, None, "文档"))
        .expect("创建文档失败");
    let asset = state
        .with_session(|session| asset_service::import_asset(session, &source.to_string_lossy()))
        .expect("导入附件失败");
    let content = json!({
        "type": "doc",
        "content": [
            {
                "type": "attachment",
                "attrs": {
                    "hash": asset.hash,
                    "name": asset.original_name,
                    "mime": asset.mime,
                    "size": asset.size,
                    "ext": asset.ext
                }
            }
        ]
    });
    state
        .with_session(|session| document_service::save_document(session, &document.id, None, content))
        .expect("保存带附件文档失败");
    let hashes = state
        .with_session(|session| session.index.document_asset_hashes(&document.id))
        .expect("查询附件引用失败");
    assert_eq!(hashes, vec![asset.hash]);
}

#[test]
fn asset_import_rejects_missing_file_and_directory() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let missing = dir.path().join("missing.txt");
    let missing_result = state.with_session(|session| {
        asset_service::import_asset(session, &missing.to_string_lossy())
    });
    assert_error_code(missing_result, "io");

    let dir_result = state.with_session(|session| {
        asset_service::import_asset(session, &dir.path().to_string_lossy())
    });
    assert_error_code(dir_result, "validation");
}

#[test]
fn asset_import_sanitizes_invalid_extension() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let source = dir.path().join("weird.x-y");
    fs::write(&source, "data").expect("写入源文件失败");
    let meta: AssetMeta = state
        .with_session(|session| asset_service::import_asset(session, &source.to_string_lossy()))
        .expect("导入附件失败");
    assert_eq!(meta.ext, "");
    assert_eq!(meta.original_name, "weird.x-y");
}

#[test]
fn operations_without_open_library_return_conflict() {
    let (_dir, state) = temp_state();
    assert!(library_service::current_library(&state)
        .expect("读取当前库失败")
        .is_none());
    assert_error_code(state.with_session(book_service::book_tree), "conflict");
    assert_error_code(
        state.with_session(note_service::list_notes),
        "conflict",
    );
    library_service::close_library(&state).expect("关闭空会话应成功");
}

#[test]
fn search_query_matches_content_and_filters_scope() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, document_id) = state
        .with_session(|session| {
            let book = book_service::create_book(session, None, "Rust 指南")?;
            let document =
                document_service::create_document(session, &book.id, None, "编辑器笔记")?;
            document_service::save_document(
                session,
                &document.id,
                None,
                json!({
                    "type": "doc",
                    "content": [
                        { "type": "paragraph", "content": [{ "type": "text", "text": "ProseMirror 富文本内核" }] }
                    ]
                }),
            )?;
            let note = note_service::create_note(session, "灵感")?;
            note_service::save_note(
                session,
                &note.id,
                None,
                json!({
                    "type": "doc",
                    "content": [
                        { "type": "paragraph", "content": [{ "type": "text", "text": "白银纪事检索" }] }
                    ]
                }),
            )?;
            Ok((book.id, document.id))
        })
        .expect("准备检索数据失败");

    let doc_hits = state
        .with_session(|session| search_service::search_query(session, "ProseMirror", None))
        .expect("检索文档失败");
    assert_eq!(doc_hits.len(), 1);
    assert_eq!(doc_hits[0].kind, "document");
    assert_eq!(doc_hits[0].id, document_id);
    assert_eq!(doc_hits[0].book_id.as_deref(), Some(book_id.as_str()));

    let book_hits = state
        .with_session(|session| search_service::search_query(session, "Rust", Some("books")))
        .expect("检索书籍失败");
    assert_eq!(book_hits.len(), 1);
    assert_eq!(book_hits[0].id, book_id);

    let filtered_out = state
        .with_session(|session| search_service::search_query(session, "Rust", Some("documents")))
        .expect("按范围检索失败");
    assert!(filtered_out.is_empty());

    let note_hits = state
        .with_session(|session| search_service::search_query(session, "检索", Some("notes")))
        .expect("检索小记失败");
    assert_eq!(note_hits.len(), 1);
    assert_eq!(note_hits[0].kind, "note");

    let blank_hits = state
        .with_session(|session| search_service::search_query(session, "   ", None))
        .expect("空关键词检索失败");
    assert!(blank_hits.is_empty());

    let invalid_scope = state
        .with_session(|session| search_service::search_query(session, "Rust", Some("bad")))
        .expect_err("非法范围应失败");
    assert_eq!(invalid_scope.code(), "validation");
}

#[test]
fn create_library_rejects_invalid_name_and_existing_root() {
    let (dir, state) = temp_state();
    let root = dir.path().join("library");
    let root_text = root.to_string_lossy().into_owned();
    assert_error_code(
        library_service::create_library(&state, &root_text, "   "),
        "validation",
    );
    library_service::create_library(&state, &root_text, "有效库").expect("创建失败");
    assert_error_code(
        library_service::create_library(&state, &root_text, "重复库"),
        "conflict",
    );
}
