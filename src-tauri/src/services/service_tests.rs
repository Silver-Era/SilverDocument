use crate::domain::model::{Book, Note};
use crate::infra::error::AppError;
use crate::services::library_service::{self, AppState, LibraryInfo, LibrarySession};
use crate::services::{
    asset_service, book_service, directory_service, document_service, note_service, search_service,
    shelf_service,
};
use crate::storage::file_store::FileStore;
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

    assert_error_code(LibrarySession::open(root_path), "conflict");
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
        .with_session(|session| book_service::create_book(session, "持久书籍"))
        .expect("创建书籍失败");
    library_service::close_library(&state).expect("关闭失败");

    let db_path = Path::new(&info.root).join("index.db");
    let _ = fs::remove_file(&db_path);
    let _ = fs::remove_file(db_path.with_extension("db-wal"));
    let _ = fs::remove_file(db_path.with_extension("db-shm"));
    assert!(!db_path.exists());

    library_service::open_library(&state, &info.root).expect("重新打开失败");
    let books = state
        .with_session(book_service::list_books)
        .expect("读取书籍失败");
    assert_eq!(books.len(), 1);
    assert_eq!(books[0].name, "持久书籍");
    let current = state
        .with_session(|session| session.index.is_current_for(&session.library.id))
        .expect("检查索引状态失败");
    assert!(current);
}

#[test]
fn book_list_is_flat_and_reorderable() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (first, second, third) = state
        .with_session(|session| {
            let first = book_service::create_book(session, "甲")?;
            let second = book_service::create_book(session, "乙")?;
            let third = book_service::create_book(session, "丙")?;
            Ok((first, second, third))
        })
        .expect("创建书籍失败");

    let moved = state
        .with_session(|session| book_service::move_book(session, &third.id, 0))
        .expect("移动书籍失败");
    assert_eq!(moved.len(), 3);
    assert_eq!(moved[0].id, third.id);
    assert_eq!(moved[1].id, first.id);
    assert_eq!(moved[2].id, second.id);
    assert_eq!(moved.iter().map(|b| b.sort_order).collect::<Vec<_>>(), vec![0, 1, 2]);

    let updated = state
        .with_session(|session| {
            book_service::update_book(
                session,
                &first.id,
                Some("  新名  ".to_string()),
                Some("  简介  ".to_string()),
            )
        })
        .expect("更新书籍失败");
    assert_eq!(updated.name, "新名");
    assert_eq!(updated.description, "简介");

    state
        .with_session(|session| book_service::delete_book(session, &first.id))
        .expect("删除书籍失败");
    let remaining = state
        .with_session(book_service::list_books)
        .expect("列出书籍失败");
    assert_eq!(remaining.len(), 2);
}

#[test]
fn delete_book_removes_internal_directories_documents_and_index() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, directory_id) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "书")?;
            let directory =
                directory_service::create_directory(session, &book.id, None, "目录", None)?;
            document_service::create_document(session, &book.id, None, "根文档")?;
            document_service::create_document(
                session,
                &book.id,
                Some(directory.id.clone()),
                "目录文档",
            )?;
            Ok((book.id, directory.id))
        })
        .expect("准备数据失败");

    state
        .with_session(|session| book_service::delete_book(session, &book_id))
        .expect("删除书籍失败");
    let (books, directories, documents) = state
        .with_session(|session| {
            Ok((
                session.index.book_count()?,
                session.index.directory_count()?,
                session.index.document_count()?,
            ))
        })
        .expect("统计索引失败");
    assert_eq!((books, directories, documents), (0, 0, 0));
    assert!(!state
        .with_session(|session| {
            Ok(session
                .store
                .paths()
                .directory_file(&book_id, &directory_id)
                .expect("计算路径失败")
                .exists())
        })
        .expect("检查文件失败"));
}

#[test]
fn directory_supports_unlimited_nesting_description_and_update() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (root, child, grandchild) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "书")?;
            let root = directory_service::create_directory(
                session,
                &book.id,
                None,
                "第一卷",
                Some("  第一卷介绍  ".to_string()),
            )?;
            let child = directory_service::create_directory(
                session,
                &book.id,
                Some(root.id.clone()),
                "第一章",
                None,
            )?;
            let grandchild = directory_service::create_directory(
                session,
                &book.id,
                Some(child.id.clone()),
                "第一节",
                None,
            )?;
            Ok((root, child, grandchild))
        })
        .expect("创建目录失败");
    assert_eq!(root.description, "第一卷介绍");
    assert_eq!(grandchild.parent_id.as_deref(), Some(child.id.as_str()));

    let updated = state
        .with_session(|session| {
            directory_service::update_directory(
                session,
                &root.id,
                Some("  新目录名  ".to_string()),
                Some("  新介绍  ".to_string()),
            )
        })
        .expect("更新目录失败");
    assert_eq!(updated.name, "新目录名");
    assert_eq!(updated.description, "新介绍");

    let directories = state
        .with_session(|session| directory_service::list_directories(session, &updated.book_id))
        .expect("列出目录失败");
    assert_eq!(directories.len(), 3);
}

#[test]
fn move_directory_reorders_moves_and_rejects_cycles() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, a, b, c) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "书")?;
            let a = directory_service::create_directory(session, &book.id, None, "甲", None)?;
            let b = directory_service::create_directory(session, &book.id, None, "乙", None)?;
            let c = directory_service::create_directory(session, &book.id, None, "丙", None)?;
            Ok((book.id, a, b, c))
        })
        .expect("创建目录失败");

    // 同级重排：把乙移到最前
    state
        .with_session(|session| directory_service::move_directory(session, &b.id, None, 0))
        .expect("重排目录失败");
    let after_reorder = state
        .with_session(|session| directory_service::list_directories(session, &book_id))
        .expect("列出目录失败");
    assert_eq!(after_reorder[0].id, b.id);
    assert_eq!(after_reorder[1].id, a.id);
    assert_eq!(after_reorder[2].id, c.id);

    // 把丙移动为乙的子目录
    state
        .with_session(|session| {
            directory_service::move_directory(session, &c.id, Some(b.id.clone()), 0)
        })
        .expect("移动目录到子级失败");
    let nested = state
        .with_session(|session| directory_service::list_directories(session, &book_id))
        .expect("列出目录失败");
    let moved_c = nested.iter().find(|item| item.id == c.id).expect("找不到目录");
    assert_eq!(moved_c.parent_id.as_deref(), Some(b.id.as_str()));

    // 把乙移动到自身后代丙之下应形成环路被拒绝
    let cycle = state.with_session(|session| {
        directory_service::move_directory(session, &b.id, Some(c.id.clone()), 0)
    });
    assert_error_code(cycle, "validation");
}

#[test]
fn delete_directory_recursively_removes_subtree_documents() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, root_id, child_id, sibling_id) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "书")?;
            let root = directory_service::create_directory(session, &book.id, None, "根目录", None)?;
            let child = directory_service::create_directory(
                session,
                &book.id,
                Some(root.id.clone()),
                "子目录",
                None,
            )?;
            let sibling =
                directory_service::create_directory(session, &book.id, None, "兄弟目录", None)?;
            document_service::create_document(session, &book.id, Some(root.id.clone()), "根文档")?;
            document_service::create_document(session, &book.id, Some(child.id.clone()), "子文档")?;
            document_service::create_document(session, &book.id, None, "独立文档")?;
            Ok((book.id, root.id, child.id, sibling.id))
        })
        .expect("准备数据失败");

    state
        .with_session(|session| directory_service::delete_directory(session, &root_id))
        .expect("删除目录失败");
    let directories = state
        .with_session(|session| directory_service::list_directories(session, &book_id))
        .expect("列出目录失败");
    assert_eq!(directories.len(), 1);
    assert_eq!(directories[0].id, sibling_id);
    let documents = state
        .with_session(|session| document_service::list_documents(session, &book_id))
        .expect("列出文档失败");
    assert_eq!(documents.len(), 1);
    assert_eq!(documents[0].title, "独立文档");
    assert!(!state
        .with_session(|session| {
            Ok(session
                .store
                .paths()
                .directory_file(&book_id, &child_id)
                .expect("计算路径失败")
                .exists())
        })
        .expect("检查文件失败"));
}

#[test]
fn document_create_list_save_and_delete_under_directory_and_root() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, directory_id, root_document, child_document) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "书")?;
            let directory =
                directory_service::create_directory(session, &book.id, None, "目录", None)?;
            let root_document =
                document_service::create_document(session, &book.id, None, "根文档")?;
            let child_document = document_service::create_document(
                session,
                &book.id,
                Some(directory.id.clone()),
                "目录文档",
            )?;
            Ok((book.id, directory.id, root_document, child_document))
        })
        .expect("创建文档失败");
    assert_eq!(root_document.directory_id, None);
    assert_eq!(
        child_document.directory_id.as_deref(),
        Some(directory_id.as_str())
    );

    let summaries = state
        .with_session(|session| document_service::list_documents(session, &book_id))
        .expect("列出文档失败");
    assert_eq!(summaries.len(), 2);
    assert!(summaries.iter().any(|item| item.directory_id.as_deref() == Some(directory_id.as_str())));

    let saved = state
        .with_session(|session| {
            document_service::save_document(
                session,
                &child_document.id,
                Some("  定稿  ".to_string()),
                json!({
                    "type": "doc",
                    "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "正文" }] }]
                }),
            )
        })
        .expect("保存文档失败");
    assert_eq!(saved.title, "定稿");
    let loaded = state
        .with_session(|session| document_service::load_document(session, &child_document.id))
        .expect("读取文档失败");
    assert_eq!(loaded, saved);
    assert_eq!(loaded.directory_id.as_deref(), Some(directory_id.as_str()));

    let invalid = state.with_session(|session| {
        document_service::save_document(session, &child_document.id, None, json!({ "type": "text" }))
    });
    assert_error_code(invalid, "validation");

    state
        .with_session(|session| document_service::delete_document(session, &child_document.id))
        .expect("删除文档失败");
    assert_error_code(
        state.with_session(|session| document_service::delete_document(session, &child_document.id)),
        "not_found",
    );
}

#[test]
fn move_document_reorders_and_moves_across_directories_and_books() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_a, book_b, dir_a1, dir_a2, doc_first, doc_second) = state
        .with_session(|session| {
            let book_a = book_service::create_book(session, "书甲")?;
            let book_b = book_service::create_book(session, "书乙")?;
            let dir_a1 =
                directory_service::create_directory(session, &book_a.id, None, "甲目录一", None)?;
            let dir_a2 =
                directory_service::create_directory(session, &book_a.id, None, "甲目录二", None)?;
            let doc_first =
                document_service::create_document(session, &book_a.id, None, "文档一")?;
            let doc_second =
                document_service::create_document(session, &book_a.id, None, "文档二")?;
            Ok((book_a.id, book_b.id, dir_a1.id, dir_a2.id, doc_first.id, doc_second.id))
        })
        .expect("准备数据失败");

    // 同一容器内重排：把文档二移到最前
    state
        .with_session(|session| {
            document_service::move_document(session, &doc_second, &book_a, None, 0)
        })
        .expect("重排文档失败");
    let docs = state
        .with_session(|session| document_service::list_documents(session, &book_a))
        .expect("列出文档失败");
    assert_eq!(docs[0].id, doc_second);
    assert_eq!(docs[1].id, doc_first);

    // 移动到甲目录一
    state
        .with_session(|session| {
            document_service::move_document(session, &doc_first, &book_a, Some(dir_a1.clone()), 0)
        })
        .expect("移动文档到目录失败");
    let docs = state
        .with_session(|session| document_service::list_documents(session, &book_a))
        .expect("列出文档失败");
    let moved = docs.iter().find(|item| item.id == doc_first).expect("找不到文档");
    assert_eq!(moved.directory_id.as_deref(), Some(dir_a1.as_str()));

    // 跨书籍移动到书乙的甲目录二（验证目录归属校验应失败）
    let wrong_dir = state.with_session(|session| {
        document_service::move_document(session, &doc_first, &book_b, Some(dir_a2.clone()), 0)
    });
    assert_error_code(wrong_dir, "validation");

    // 跨书籍移动到书乙根级
    let moved_doc = state
        .with_session(|session| {
            document_service::move_document(session, &doc_first, &book_b, None, 0)
        })
        .expect("跨书移动文档失败");
    assert_eq!(moved_doc.book_id, book_b);
    assert_eq!(moved_doc.directory_id, None);
    let a_docs = state
        .with_session(|session| document_service::list_documents(session, &book_a))
        .expect("列出书甲文档失败");
    assert_eq!(a_docs.len(), 1);
    let b_docs = state
        .with_session(|session| document_service::list_documents(session, &book_b))
        .expect("列出书乙文档失败");
    assert_eq!(b_docs.len(), 1);
    let indexed_book = state
        .with_session(|session| session.index.document_book_id(&doc_first))
        .expect("查询索引失败");
    assert_eq!(indexed_book, Some(book_b.clone()));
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
    assert_eq!(bytes_result.0, "text/plain");
    assert_eq!(bytes_result.1, "相同内容".as_bytes());
    assert_error_code(
        state.with_session(|session| asset_service::asset_bytes(session, &"0".repeat(64))),
        "io",
    );

    let missing = dir.path().join("missing.txt");
    let missing_result = state.with_session(|session| {
        asset_service::import_asset(session, &missing.to_string_lossy())
    });
    assert_error_code(missing_result, "io");
}

#[test]
fn document_with_attachment_records_index_reference() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let source = dir.path().join("源码.rs");
    fs::write(&source, "fn main() {}").expect("写入源文件失败");
    let book = state
        .with_session(|session| book_service::create_book(session, "书"))
        .expect("创建书籍失败");
    let document = state
        .with_session(|session| {
            document_service::create_document(session, &book.id, None, "文档")
        })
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
fn search_query_matches_each_kind_and_filters_scope() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, directory_id, document_id) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "Rust 指南")?;
            let directory = directory_service::create_directory(
                session,
                &book.id,
                None,
                "编辑器目录",
                Some("收录 ProseMirror 章节".to_string()),
            )?;
            let document = document_service::create_document(
                session,
                &book.id,
                Some(directory.id.clone()),
                "编辑器笔记",
            )?;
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
            Ok((book.id, directory.id, document.id))
        })
        .expect("准备检索数据失败");

    let doc_hits = state
        .with_session(|session| search_service::search_query(session, "ProseMirror", Some("documents")))
        .expect("检索文档失败");
    assert_eq!(doc_hits.len(), 1);
    assert_eq!(doc_hits[0].id, document_id);

    let dir_hits = state
        .with_session(|session| search_service::search_query(session, "ProseMirror", Some("directories")))
        .expect("检索目录失败");
    assert_eq!(dir_hits.len(), 1);
    assert_eq!(dir_hits[0].id, directory_id);

    let book_hits = state
        .with_session(|session| search_service::search_query(session, "Rust", Some("books")))
        .expect("检索书籍失败");
    assert_eq!(book_hits.len(), 1);
    assert_eq!(book_hits[0].id, book_id);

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
fn operations_without_open_library_return_conflict() {
    let (_dir, state) = temp_state();
    assert!(library_service::current_library(&state)
        .expect("读取当前库失败")
        .is_none());
    assert_error_code(state.with_session(book_service::list_books), "conflict");
    assert_error_code(state.with_session(note_service::list_notes), "conflict");
    library_service::close_library(&state).expect("关闭空会话应成功");
}

#[test]
fn shelf_crud_reorder_and_index_sync() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (second, third) = state
        .with_session(|session| {
            let shelves = shelf_service::list_shelves(session)?;
            assert_eq!(shelves.len(), 1);
            assert_eq!(shelves[0].name, "默认书架");
            let second = shelf_service::create_shelf(session, "第二书架")?;
            let third = shelf_service::create_shelf(session, "第三书架")?;
            Ok((second, third))
        })
        .expect("创建书架失败");

    let renamed = state
        .with_session(|session| {
            shelf_service::update_shelf(session, &second.id, Some("  改名书架  ".to_string()))
        })
        .expect("重命名书架失败");
    assert_eq!(renamed.name, "改名书架");

    let reordered = state
        .with_session(|session| shelf_service::move_shelf(session, &third.id, 0))
        .expect("调整书架顺序失败");
    assert_eq!(reordered[0].id, third.id);
    assert_eq!(reordered.iter().map(|item| item.sort_order).collect::<Vec<_>>(), vec![0, 1, 2]);

    state
        .with_session(|session| shelf_service::delete_shelf(session, &third.id))
        .expect("删除书架失败");
    let (shelves, shelf_count) = state
        .with_session(|session| {
            Ok((
                shelf_service::list_shelves(session)?,
                session.index.shelf_count()?,
            ))
        })
        .expect("读取书架失败");
    assert_eq!(shelves.len(), 2);
    assert_eq!(shelf_count, 2);
}

#[test]
fn books_shelve_unshelve_and_reorder_within_groups() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (shelf_id, first, second, third) = state
        .with_session(|session| {
            let shelf = shelf_service::create_shelf(session, "书架甲")?;
            let first = book_service::create_book(session, "未上架甲")?;
            let second = book_service::create_book(session, "未上架乙")?;
            let third = book_service::create_book_in_shelf(session, "已上架丙", Some(shelf.id.clone()))?;
            Ok((shelf.id, first, second, third))
        })
        .expect("准备书籍失败");
    assert_eq!(first.shelf_id, None);
    assert_eq!(third.shelf_id.as_deref(), Some(shelf_id.as_str()));

    // 上架第一本，追加到书架末尾
    let shelved = state
        .with_session(|session| {
            book_service::shelve_book(session, &first.id, Some(shelf_id.clone()))
        })
        .expect("上架失败");
    assert_eq!(shelved.shelf_id.as_deref(), Some(shelf_id.as_str()));
    let shelf_books = state
        .with_session(book_service::list_books)
        .expect("列出书籍失败")
        .into_iter()
        .filter(|book| book.shelf_id.as_deref() == Some(shelf_id.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(shelf_books.iter().map(|book| book.id.as_str()).collect::<Vec<_>>(), vec![third.id.as_str(), first.id.as_str()]);
    let unshelved = state
        .with_session(book_service::list_books)
        .expect("列出书籍失败")
        .into_iter()
        .filter(|book| book.shelf_id.is_none())
        .collect::<Vec<_>>();
    assert_eq!(unshelved.len(), 1);
    assert_eq!(unshelved[0].id, second.id);
    assert_eq!(unshelved[0].sort_order, 0);

    // 书架内重排：把第一本移到最前
    state
        .with_session(|session| book_service::move_book(session, &first.id, 0))
        .expect("书架内重排失败");
    let shelf_books = state
        .with_session(book_service::list_books)
        .expect("列出书籍失败")
        .into_iter()
        .filter(|book| book.shelf_id.as_deref() == Some(shelf_id.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(shelf_books[0].id, first.id);
    assert_eq!(shelf_books[1].id, third.id);

    // 下架第三本，追加到未上架组末尾
    state
        .with_session(|session| book_service::shelve_book(session, &third.id, None))
        .expect("下架失败");
    let unshelved = state
        .with_session(book_service::list_books)
        .expect("列出书籍失败")
        .into_iter()
        .filter(|book| book.shelf_id.is_none())
        .collect::<Vec<_>>();
    assert_eq!(unshelved.iter().map(|book| book.id.as_str()).collect::<Vec<_>>(), vec![second.id.as_str(), third.id.as_str()]);
    assert_eq!(unshelved.iter().map(|book| book.sort_order).collect::<Vec<_>>(), vec![0, 1]);
}

#[test]
fn delete_shelf_moves_books_to_unshelved_end() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (shelf_a, shelf_b) = state
        .with_session(|session| {
            let shelf_a = shelf_service::create_shelf(session, "书架甲")?;
            let shelf_b = shelf_service::create_shelf(session, "书架乙")?;
            book_service::create_book(session, "未上架书")?;
            book_service::create_book_in_shelf(session, "甲书一", Some(shelf_a.id.clone()))?;
            book_service::create_book_in_shelf(session, "甲书二", Some(shelf_a.id.clone()))?;
            book_service::create_book_in_shelf(session, "乙书", Some(shelf_b.id.clone()))?;
            Ok((shelf_a, shelf_b))
        })
        .expect("准备数据失败");

    state
        .with_session(|session| shelf_service::delete_shelf(session, &shelf_a.id))
        .expect("删除书架失败");
    let books = state
        .with_session(book_service::list_books)
        .expect("列出书籍失败");
    let unshelved = books
        .iter()
        .filter(|book| book.shelf_id.is_none())
        .map(|book| book.name.as_str())
        .collect::<Vec<_>>();
    assert_eq!(unshelved, vec!["未上架书", "甲书一", "甲书二"]);
    let remaining = books
        .iter()
        .filter(|book| book.shelf_id.as_deref() == Some(shelf_b.id.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].name, "乙书");
    assert_eq!(remaining[0].sort_order, 0);
}

#[test]
fn legacy_library_migrates_books_into_default_shelf() {
    let dir = tempdir().expect("创建临时目录失败");
    let root = dir.path().join("legacy");
    let store = FileStore::new(&root);
    store.create_library("旧文档库").expect("创建旧库失败");
    let first = Book::new("旧书一", 0).expect("构造书籍失败");
    let second = Book::new("旧书二", 1).expect("构造书籍失败");
    store.save_book(&first).expect("保存旧书失败");
    store.save_book(&second).expect("保存旧书失败");
    drop(store);

    let mut session = LibrarySession::open(&root).expect("打开旧库失败");
    let shelves = shelf_service::list_shelves(&mut session).expect("列出书架失败");
    assert_eq!(shelves.len(), 1);
    assert_eq!(shelves[0].name, "默认书架");
    let books = book_service::list_books(&mut session).expect("列出书籍失败");
    assert_eq!(books.len(), 2);
    assert_eq!(books[0].id, first.id);
    assert_eq!(books[1].id, second.id);
    assert!(books.iter().all(|book| book.shelf_id.as_deref() == Some(shelves[0].id.as_str())));
    assert_eq!(books.iter().map(|book| book.sort_order).collect::<Vec<_>>(), vec![0, 1]);
    assert!(session.library.shelves_ready);
    assert_eq!(session.index.shelf_count().expect("统计书架失败"), 1);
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
