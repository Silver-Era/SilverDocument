use crate::domain::model::{Book, Note};
use crate::infra::error::AppError;
use crate::services::library_service::{self, AppState, LibraryInfo, LibrarySession};
use crate::services::{
    asset_service, book_service, bookmark_service, directory_service, document_service,
    file_chain_service, keybinding_service, note_service, search_service, shelf_service,
    shortcut_service, stats_service,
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
fn note_transfer_to_book_creates_documents_and_optionally_deletes_note() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, directory_id, note_id, content) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "收容书")?;
            let directory =
                directory_service::create_directory(session, &book.id, None, "收容目录", None)?;
            let note = note_service::create_note(session, "待转入小记")?;
            let content = json!({
                "type": "doc",
                "content": [{
                    "type": "paragraph",
                    "content": [{ "type": "text", "text": "小记正文" }]
                }]
            });
            note_service::save_note(session, &note.id, Some("小记标题".to_string()), content.clone())?;
            Ok((book.id, directory.id, note.id, content))
        })
        .expect("准备转入数据失败");

    // 第一次转入目录并保留原小记
    let first = state
        .with_session(|session| {
            note_service::transfer_note_to_book(
                session,
                &note_id,
                &book_id,
                Some(directory_id.clone()),
                true,
            )
        })
        .expect("第一次转入失败");
    assert_eq!(first.document.title, "小记标题");
    assert_eq!(first.document.content, content);
    assert_eq!(first.document.directory_id.as_deref(), Some(directory_id.as_str()));
    assert_eq!(first.book_id, book_id);
    assert_eq!(first.book_name, "收容书");
    assert!(!first.note_deleted);
    assert_eq!(
        state
            .with_session(note_service::list_notes)
            .expect("列出小记失败")
            .len(),
        1
    );

    // 同一篇小记可再次插入到书籍根级，生成独立文档
    let second = state
        .with_session(|session| {
            note_service::transfer_note_to_book(session, &note_id, &book_id, None, true)
        })
        .expect("第二次转入失败");
    assert_ne!(second.document.id, first.document.id);
    assert_eq!(second.document.directory_id, None);
    assert!(!second.note_deleted);
    assert_eq!(
        state
            .with_session(|session| document_service::list_documents(session, &book_id))
            .expect("列出文档失败")
            .len(),
        2
    );

    // 第三次不保留原小记：插入后删除小记并同步索引
    let third = state
        .with_session(|session| {
            note_service::transfer_note_to_book(session, &note_id, &book_id, None, false)
        })
        .expect("第三次转入失败");
    assert!(third.note_deleted);
    assert_ne!(third.document.id, second.document.id);
    assert!(state
        .with_session(note_service::list_notes)
        .expect("列出小记失败")
        .is_empty());
    assert_eq!(
        state
            .with_session(|session| session.index.note_count())
            .expect("统计小记索引失败"),
        0
    );
    assert_eq!(
        state
            .with_session(|session| document_service::list_documents(session, &book_id))
            .expect("列出文档失败")
            .len(),
        3
    );

    // 校验：不存在的小记与非法目录均拒绝且不产生残留文档
    assert_error_code(
        state.with_session(|session| {
            note_service::transfer_note_to_book(session, "missing-note", &book_id, None, true)
        }),
        "not_found",
    );
    let other_book_id = state
        .with_session(|session| book_service::create_book(session, "另一本书").map(|book| book.id))
        .expect("创建另一本书失败");
    let other_dir_id = state
        .with_session(|session| {
            directory_service::create_directory(session, &other_book_id, None, "他书目录", None)
                .map(|directory| directory.id)
        })
        .expect("创建他书目录失败");
    let fresh_note_id = state
        .with_session(|session| note_service::create_note(session, "新小记").map(|note| note.id))
        .expect("创建新小记失败");
    assert_error_code(
        state.with_session(|session| {
            note_service::transfer_note_to_book(
                session,
                &fresh_note_id,
                &book_id,
                Some(other_dir_id),
                true,
            )
        }),
        "validation",
    );
    assert_eq!(
        state
            .with_session(|session| document_service::list_documents(session, &book_id))
            .expect("列出文档失败")
            .len(),
        3
    );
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

#[test]
fn remove_recent_libraries_supports_single_and_batch() {
    let (dir, state) = temp_state();
    let first_root = dir.path().join("first");
    let second_root = dir.path().join("second");
    let third_root = dir.path().join("third");
    let first_text = first_root.to_string_lossy().into_owned();
    let second_text = second_root.to_string_lossy().into_owned();
    let third_text = third_root.to_string_lossy().into_owned();
    library_service::create_library(&state, &first_text, "第一库").expect("创建第一库失败");
    library_service::close_library(&state).expect("关闭失败");
    library_service::create_library(&state, &second_text, "第二库").expect("创建第二库失败");
    library_service::close_library(&state).expect("关闭失败");
    library_service::create_library(&state, &third_text, "第三库").expect("创建第三库失败");
    let recent = library_service::recent_libraries(&state).expect("读取最近列表失败");
    assert_eq!(recent.len(), 3);

    // 单条删除
    let after_single = library_service::remove_recent_libraries(&state, vec![second_text.clone()])
        .expect("单条删除失败");
    assert_eq!(
        after_single.iter().map(|entry| entry.root.as_str()).collect::<Vec<_>>(),
        vec![third_text.as_str(), first_text.as_str()]
    );
    // 批量删除
    let after_batch = library_service::remove_recent_libraries(&state, vec![
        first_text.clone(),
        third_text.clone(),
    ])
    .expect("批量删除失败");
    assert!(after_batch.is_empty());
    // 删除不存在的记录保持空列表
    let still_empty = library_service::remove_recent_libraries(&state, vec!["不存在".to_string()])
        .expect("删除不存在记录失败");
    assert!(still_empty.is_empty());
    // 原始文件不被删除
    assert!(first_root.exists());
    assert!(third_root.exists());
}

#[test]
fn bookmark_lifecycle_mount_search_and_cleanup() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, other_book_id, doc_a, doc_b, other_doc) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "书签书")?;
            let other_book = book_service::create_book(session, "另一本书")?;
            let doc_a = document_service::create_document(session, &book.id, None, "文档甲")?;
            let doc_b = document_service::create_document(session, &book.id, None, "文档乙")?;
            let other_doc =
                document_service::create_document(session, &other_book.id, None, "他书文档")?;
            Ok((book.id, other_book.id, doc_a.id, doc_b.id, other_doc.id))
        })
        .expect("准备数据失败");

    // 创建普通标签书签
    let tag_bookmark = state
        .with_session(|session| {
            bookmark_service::create_bookmark(
                session,
                &book_id,
                "紧急待办",
                vec!["紧急".to_string(), "待办".to_string(), "紧急".to_string()],
                Some("#c45c5c".to_string()),
                Some("tag".to_string()),
                Some("标签书签说明".to_string()),
                None,
                None,
                None,
            )
        })
        .expect("创建标签书签失败");
    assert_eq!(tag_bookmark.tags, vec!["紧急", "待办"]);
    assert!(tag_bookmark.start_at.is_none());

    // 倒计时书签缺少必要时间时应拒绝
    assert_error_code(
        state.with_session(|session| {
            bookmark_service::create_bookmark(
                session,
                &book_id,
                "缺少时间",
                vec![],
                None,
                Some("countdown".to_string()),
                None,
                Some("2026-12-20T08:00:00Z".to_string()),
                None,
                None,
            )
        }),
        "validation",
    );
    // 开始时间晚于结束时间应拒绝
    assert_error_code(
        state.with_session(|session| {
            bookmark_service::create_bookmark(
                session,
                &book_id,
                "时间倒置",
                vec![],
                None,
                Some("countdown".to_string()),
                None,
                Some("2026-12-22T08:00:00Z".to_string()),
                Some("2026-12-21T08:00:00Z".to_string()),
                Some("2026-12-23T08:00:00Z".to_string()),
            )
        }),
        "validation",
    );
    // 创建倒计时书签
    let countdown_bookmark = state
        .with_session(|session| {
            bookmark_service::create_bookmark(
                session,
                &book_id,
                "资产生成冲刺",
                vec!["冲刺".to_string(), "截止".to_string()],
                Some("#4f6b86".to_string()),
                Some("countdown".to_string()),
                None,
                Some("2026-12-20T00:00:00+08:00".to_string()),
                Some("2026-12-25T00:00:00+08:00".to_string()),
                Some("2026-12-31T23:59:59+08:00".to_string()),
            )
        })
        .expect("创建倒计时书签失败");
    assert_eq!(countdown_bookmark.kind, "countdown");
    assert_eq!(
        countdown_bookmark.start_at.as_deref(),
        Some("2026-12-19T16:00:00Z")
    );

    // 挂载到两篇文档
    let mounted = state
        .with_session(|session| {
            bookmark_service::set_bookmark_documents(
                session,
                &tag_bookmark.id,
                vec![doc_a.clone(), doc_b.clone(), doc_a.clone()],
            )
        })
        .expect("挂载文档失败");
    assert_eq!(mounted.document_ids, vec![doc_a.clone(), doc_b.clone()]);
    // 跨书文档不允许挂载
    assert_error_code(
        state.with_session(|session| {
            bookmark_service::set_bookmark_documents(session, &tag_bookmark.id, vec![other_doc.clone()])
        }),
        "validation",
    );

    // 按标签或名称检索文档
    let by_tag = state
        .with_session(|session| search_service::search_query(session, "紧急", Some("bookmarks")))
        .expect("按标签检索失败");
    assert_eq!(by_tag.len(), 2);
    assert!(by_tag.iter().all(|record| record.kind == "document"));
    assert!(by_tag[0].snippet.contains("紧急待办"));
    let by_name = state
        .with_session(|session| search_service::search_query(session, "资产生成", Some("bookmarks")))
        .expect("按名称检索失败");
    assert!(by_name.is_empty());

    // 更新书签名称与颜色
    let updated = state
        .with_session(|session| {
            bookmark_service::update_bookmark(
                session,
                &tag_bookmark.id,
                bookmark_service::BookmarkPatch {
                    name: Some("重要事项".to_string()),
                    color: Some("#2f7d5b".to_string()),
                    ..Default::default()
                },
            )
        })
        .expect("更新书签失败");
    assert_eq!(updated.name, "重要事项");
    assert_eq!(updated.color, "#2f7d5b");
    assert_eq!(updated.tags, vec!["紧急", "待办"]);

    // 删除文档后自动清理挂载关系
    state
        .with_session(|session| document_service::delete_document(session, &doc_a))
        .expect("删除文档失败");
    let bookmarks = state
        .with_session(|session| bookmark_service::list_bookmarks(session, &book_id))
        .expect("列出书签失败");
    let tag_after_delete = bookmarks
        .iter()
        .find(|bookmark| bookmark.id == tag_bookmark.id)
        .expect("应保留标签书签");
    assert_eq!(tag_after_delete.document_ids, vec![doc_b.clone()]);

    // 跨书移动文档后从原书籍书签中移除
    let moved = state
        .with_session(|session| {
            document_service::move_document(session, &doc_b, &other_book_id, None, 0)
        })
        .expect("跨书移动失败");
    assert_eq!(moved.book_id, other_book_id);
    let bookmarks = state
        .with_session(|session| bookmark_service::list_bookmarks(session, &book_id))
        .expect("列出书签失败");
    let tag_after_move = bookmarks
        .iter()
        .find(|bookmark| bookmark.id == tag_bookmark.id)
        .expect("应保留标签书签");
    assert!(tag_after_move.document_ids.is_empty());

    // 删除书签
    state
        .with_session(|session| bookmark_service::delete_bookmark(session, &tag_bookmark.id))
        .expect("删除书签失败");
    let remaining = state
        .with_session(|session| bookmark_service::list_bookmarks(session, &book_id))
        .expect("列出书签失败");
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, countdown_bookmark.id);
}

#[test]
fn countup_bookmark_requires_start_and_supports_optional_end() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let book_id = state
        .with_session(|session| Ok(book_service::create_book(session, "正计时书")?.id))
        .expect("创建书籍失败");

    // 缺少开始时间应拒绝
    assert_error_code(
        state.with_session(|session| {
            bookmark_service::create_bookmark(
                session,
                &book_id,
                "缺少开始",
                vec![],
                None,
                Some("countup".to_string()),
                None,
                None,
                None,
                None,
            )
        }),
        "validation",
    );
    // 结束时间早于开始时间应拒绝
    assert_error_code(
        state.with_session(|session| {
            bookmark_service::create_bookmark(
                session,
                &book_id,
                "结束早于开始",
                vec![],
                None,
                Some("countup".to_string()),
                None,
                Some("2026-12-20T10:00:00+08:00".to_string()),
                Some("2026-12-20T09:00:00+08:00".to_string()),
                None,
            )
        }),
        "validation",
    );

    // 仅开始时间的持续正计时
    let running = state
        .with_session(|session| {
            bookmark_service::create_bookmark(
                session,
                &book_id,
                "持续正计时",
                vec!["计时".to_string()],
                Some("#3a7ca5".to_string()),
                Some("countup".to_string()),
                None,
                Some("2026-12-20T00:00:00+08:00".to_string()),
                None,
                None,
            )
        })
        .expect("创建正计时书签失败");
    assert_eq!(running.kind, "countup");
    assert_eq!(running.start_at.as_deref(), Some("2026-12-19T16:00:00Z"));
    assert!(running.end_at.is_none());
    assert!(running.deadline_at.is_none());

    // 带结束时间的正计时（到结束时间停止计时）
    let bounded = state
        .with_session(|session| {
            bookmark_service::create_bookmark(
                session,
                &book_id,
                "阶段正计时",
                vec![],
                None,
                Some("countup".to_string()),
                None,
                Some("2026-12-20T00:00:00+08:00".to_string()),
                Some("2026-12-25T00:00:00+08:00".to_string()),
                None,
            )
        })
        .expect("创建带结束时间正计时失败");
    assert_eq!(bounded.end_at.as_deref(), Some("2026-12-24T16:00:00Z"));
    assert!(bounded.deadline_at.is_none());

    // 更新清空结束时间后变为持续计时
    let cleared = state
        .with_session(|session| {
            bookmark_service::update_bookmark(
                session,
                &bounded.id,
                bookmark_service::BookmarkPatch {
                    end_at: Some(String::new()),
                    ..Default::default()
                },
            )
        })
        .expect("清空结束时间失败");
    assert!(cleared.end_at.is_none());
    // 更新开始时间为空应拒绝
    assert_error_code(
        state.with_session(|session| {
            bookmark_service::update_bookmark(
                session,
                &bounded.id,
                bookmark_service::BookmarkPatch {
                    start_at: Some(String::new()),
                    ..Default::default()
                },
            )
        }),
        "validation",
    );
}

#[test]
fn file_chain_items_add_move_remove_and_cleanup() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let media_path = dir.path().join("sample.png");
    fs::write(&media_path, "示例媒体图片内容").expect("写入示例文件失败");
    let text_path = dir.path().join("plain.txt");
    fs::write(&text_path, "示例纯文本").expect("写入纯文本样本失败");
    let media_path_text = media_path.to_string_lossy().into_owned();
    let text_path_text = text_path.to_string_lossy().into_owned();
    let (book_id, other_book_id, doc_a, doc_b, asset, text_asset) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "文件链书")?;
            let other_book = book_service::create_book(session, "目标书")?;
            let doc_a = document_service::create_document(session, &book.id, None, "文档甲")?;
            let doc_b = document_service::create_document(session, &book.id, None, "文档乙")?;
            let asset = asset_service::import_asset(session, &media_path_text)?;
            let text_asset = asset_service::import_asset(session, &text_path_text)?;
            // 在文档甲正文中引用附件，供书籍附件列表查询；并赋予标题结构作为超文本内容
            let content = json!({
                "type": "doc",
                "content": [
                    { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "章节一" }] },
                    { "type": "paragraph", "content": [{ "type": "text", "text": "正文" }] },
                    { "type": "attachment", "attrs": {
                        "hash": asset.hash,
                        "name": asset.original_name,
                        "mime": asset.mime,
                        "size": asset.size,
                        "ext": asset.ext
                    }}
                ]
            });
            document_service::save_document(session, &doc_a.id, None, content)?;
            // 文档乙同样具备超文本结构（标题）
            let content_b = json!({
                "type": "doc",
                "content": [
                    { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "乙章节" }] }
                ]
            });
            document_service::save_document(session, &doc_b.id, None, content_b)?;
            Ok((book.id, other_book.id, doc_a.id, doc_b.id, asset, text_asset))
        })
        .expect("准备数据失败");

    // 初始文件链为空
    let empty = state
        .with_session(|session| file_chain_service::get_file_chain(session, &book_id))
        .expect("读取文件链失败");
    assert!(empty.items.is_empty());

    // 依次添加两个文档链项（一个带锚点）与一个附件链项
    state
        .with_session(|session| {
            file_chain_service::add_document_item(
                session,
                &book_id,
                &doc_a,
                Some("  章节一  ".to_string()),
            )
        })
        .expect("添加文档链项失败");
    state
        .with_session(|session| file_chain_service::add_document_item(session, &book_id, &doc_b, None))
        .expect("添加文档链项失败");
    let chain = state
        .with_session(|session| {
            file_chain_service::add_attachment_item(
                session,
                &book_id,
                &asset.hash,
                Some("播放素材".to_string()),
            )
        })
        .expect("添加附件链项失败");
    assert_eq!(chain.items.len(), 3);
    assert_eq!(chain.items[0].anchor.as_deref(), Some("章节一"));
    assert_eq!(chain.items[2].title, "播放素材");
    assert_eq!(chain.items[2].kind, "attachment");
    assert_eq!(chain.items[2].asset_mime.as_deref(), Some(asset.mime.as_str()));

    // 纯文本文件不允许加入文件链
    assert_error_code(
        state.with_session(|session| {
            file_chain_service::add_attachment_item(session, &book_id, &text_asset.hash, None)
        }),
        "validation",
    );

    // 书内附件列应包含引用的附件
    let book_assets = state
        .with_session(|session| asset_service::list_book_assets(session, &book_id))
        .expect("列出书内附件失败");
    assert_eq!(book_assets.len(), 1);
    assert_eq!(book_assets[0].hash, asset.hash);

    // 将文档乙链项移动到首位
    let moved = state
        .with_session(|session| {
            file_chain_service::move_item(session, &book_id, &chain.items[1].id, 0)
        })
        .expect("移动链项失败");
    assert_eq!(moved.items[0].document_id.as_deref(), Some(doc_b.as_str()));

    // 移除附件链项
    let removed = state
        .with_session(|session| {
            file_chain_service::remove_item(session, &book_id, &chain.items[2].id)
        })
        .expect("移除链项失败");
    assert_eq!(removed.items.len(), 2);
    assert!(removed.items.iter().all(|item| item.kind == "document"));

    // 跨书移动文档甲后自动清理原书籍链项
    state
        .with_session(|session| {
            document_service::move_document(session, &doc_a, &other_book_id, None, 0)
        })
        .expect("跨书移动失败");
    let after_move = state
        .with_session(|session| file_chain_service::get_file_chain(session, &book_id))
        .expect("读取文件链失败");
    assert_eq!(after_move.items.len(), 1);
    assert_eq!(after_move.items[0].document_id.as_deref(), Some(doc_b.as_str()));

    // 删除文档乙后文件链清空
    state
        .with_session(|session| document_service::delete_document(session, &doc_b))
        .expect("删除文档失败");
    let after_delete = state
        .with_session(|session| file_chain_service::get_file_chain(session, &book_id))
        .expect("读取文件链失败");
    assert!(after_delete.items.is_empty());
}

#[test]
fn file_chain_scan_builds_documents_in_tree_order_and_deduplicates() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let sample_path = dir.path().join("scan.png");
    fs::write(&sample_path, "扫描图片附件").expect("写入附件样本失败");
    let sample_text = sample_path.to_string_lossy().into_owned();
    let text_path = dir.path().join("scan.txt");
    fs::write(&text_path, "扫描纯文本") .expect("写入纯文本样本失败");
    let text_path_text = text_path.to_string_lossy().into_owned();
    let (book_id, doc_root, doc_nested, doc_month, plain_doc, other_book_doc, asset_hash, text_asset_hash) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "扫描书")?;
            let other_book = book_service::create_book(session, "其他书")?;
            let year = directory_service::create_directory(session, &book.id, None, "2026年", None)?;
            let month = directory_service::create_directory(
                session,
                &book.id,
                Some(year.id.clone()),
                "01月",
                None,
            )?;
            // 根级文档位于年份目录之前
            let doc_root = document_service::create_document(session, &book.id, None, "根文档")?;
            let doc_nested = document_service::create_document(
                session,
                &book.id,
                Some(month.id.clone()),
                "月内文档",
            )?;
            let doc_month = document_service::create_document(
                session,
                &book.id,
                Some(year.id.clone()),
                "年内文档",
            )?;
            // 为三篇文档写入标题结构，使其成为超文本内容
            let hypertext = json!({
                "type": "doc",
                "content": [
                    { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "标题" }] }
                ]
            });
            document_service::save_document(session, &doc_root.id, None, hypertext.clone())?;
            document_service::save_document(session, &doc_nested.id, None, hypertext.clone())?;
            document_service::save_document(session, &doc_month.id, None, hypertext.clone())?;
            // 创建一篇纯文本代码文件文档，扫描时不应被收录
            let plain_doc = document_service::create_document(session, &book.id, None, "纯文本文件")?;
            let plain_content = json!({
                "type": "doc",
                "content": [
                    { "type": "codeBlock", "content": [{ "type": "text", "text": "plain text" }] }
                ]
            });
            document_service::save_document(session, &plain_doc.id, None, plain_content)?;
            let other_book_doc = document_service::create_document(
                session,
                &other_book.id,
                None,
                "他书文档",
            )?;
            let asset = asset_service::import_asset(session, &sample_text)?;
            let text_asset = asset_service::import_asset(session, &text_path_text)?;
            Ok((
                book.id,
                doc_root.id,
                doc_nested.id,
                doc_month.id,
                plain_doc.id,
                other_book_doc.id,
                asset.hash,
                text_asset.hash,
            ))
        })
        .expect("准备数据失败");

    // 首次自动扫描按混合树顺序生成文档链项
    let scanned = state
        .with_session(|session| file_chain_service::scan_book_documents(session, &book_id, None))
        .expect("自动扫描失败");
    let scanned_ids: Vec<&str> = scanned
        .items
        .iter()
        .filter_map(|item| item.document_id.as_deref())
        .collect();
    assert_eq!(scanned.items.len(), 3);
    assert!(scanned_ids.contains(&doc_root.as_str()));
    assert!(scanned_ids.contains(&doc_nested.as_str()));
    assert!(scanned_ids.contains(&doc_month.as_str()));
    assert!(!scanned_ids.contains(&other_book_doc.as_str()));
    // 纯文本文件文档不应被自动扫描收录
    assert!(!scanned_ids.contains(&plain_doc.as_str()));
    // 候选文档列表同样不包含纯文本文件
    let candidates = state
        .with_session(|session| file_chain_service::list_hypertext_documents(session, &book_id))
        .expect("列出超文本文档失败");
    assert_eq!(candidates.len(), 3);
    assert!(candidates.iter().all(|doc| doc.id != plain_doc));
    // 手动添加纯文本文档应被拒绝
    assert_error_code(
        state.with_session(|session| {
            file_chain_service::add_document_item(session, &book_id, &plain_doc, None)
        }),
        "validation",
    );
    // 手动添加纯文本附件应被拒绝
    assert_error_code(
        state.with_session(|session| {
            file_chain_service::add_attachment_item(session, &book_id, &text_asset_hash, None)
        }),
        "validation",
    );

    // 再次扫描不重复追加
    let again = state
        .with_session(|session| {
            file_chain_service::scan_book_documents(session, &book_id, Some("append"))
        })
        .expect("重复扫描失败");
    assert_eq!(again.items.len(), 3);
    assert_eq!(again.items, scanned.items);

    // 添加附件链项后使用重建模式：附件保留并重建全部文档项
    let with_attachment = state
        .with_session(|session| {
            file_chain_service::add_attachment_item(session, &book_id, &asset_hash, None)
        })
        .expect("添加附件链项失败");
    assert_eq!(with_attachment.items.len(), 4);
    let rebuilt = state
        .with_session(|session| {
            file_chain_service::scan_book_documents(session, &book_id, Some("rebuild"))
        })
        .expect("重建扫描失败");
    let attachment_count = rebuilt
        .items
        .iter()
        .filter(|item| item.kind == "attachment")
        .count();
    let document_count = rebuilt
        .items
        .iter()
        .filter(|item| item.kind == "document")
        .count();
    assert_eq!(attachment_count, 1);
    assert_eq!(document_count, 3);

    // 非法模式应拒绝
    assert_error_code(
        state.with_session(|session| {
            file_chain_service::scan_book_documents(session, &book_id, Some("unknown"))
        }),
        "validation",
    );
}

#[test]
fn content_and_hierarchy_stats_count_words_and_chars() {
    // 文本计数规则：CJK 字符逐个计词，连续字母数字计为一个词，字符数不含空白
    let text_stats = stats_service::count_text("你好 world 123！\n测试");
    assert_eq!(text_stats.word_count, 6);
    assert_eq!(text_stats.char_count, 13);

    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (book_id, other_book_id, nested_dir_id, doc_root_id) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "统计书")?;
            let other_book = book_service::create_book(session, "统计书二")?;
            let root_dir = directory_service::create_directory(session, &book.id, None, "第一章", None)?;
            let nested_dir = directory_service::create_directory(
                session,
                &book.id,
                Some(root_dir.id),
                "第一节",
                None,
            )?;
            let doc_root = document_service::create_document(session, &book.id, None, "根文档")?;
            let content_root = json!({
                "type": "doc",
                "content": [
                    { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "标题" }] },
                    { "type": "paragraph", "content": [{ "type": "text", "text": "你好 world" }] }
                ]
            });
            document_service::save_document(session, &doc_root.id, None, content_root)?;
            let doc_nested = document_service::create_document(
                session,
                &book.id,
                Some(nested_dir.id.clone()),
                "嵌套文档",
            )?;
            let content_nested = json!({
                "type": "doc",
                "content": [
                    { "type": "paragraph", "content": [{ "type": "text", "text": "测试 123！" }] }
                ]
            });
            document_service::save_document(session, &doc_nested.id, None, content_nested)?;
            let doc_other = document_service::create_document(session, &other_book.id, None, "他书文档")?;
            let content_other = json!({
                "type": "doc",
                "content": [
                    { "type": "paragraph", "content": [{ "type": "text", "text": "其他书内容" }] }
                ]
            });
            document_service::save_document(session, &doc_other.id, None, content_other)?;
            Ok((book.id, other_book.id, nested_dir.id, doc_root.id))
        })
        .expect("准备统计数据失败");

    // 单文档统计：标题(2字) + 你好(2) + world(1词) => 5 词；字符数 2+2+5=9
    let doc_stats = state
        .with_session(|session| stats_service::document_stats(session, &doc_root_id))
        .expect("单文档统计失败");
    assert_eq!(doc_stats.word_count, 5);
    assert_eq!(doc_stats.char_count, 9);

    // 书籍统计：根文档 5 词 + 嵌套文档（测试=2词、123=1词）3词 => 8 词；目录递归统计到父目录
    let book_stats = state
        .with_session(|session| stats_service::book_stats(session, &book_id))
        .expect("书籍统计失败");
    assert_eq!(book_stats.document_count, 2);
    assert_eq!(book_stats.directory_count, 2);
    assert_eq!(book_stats.word_count, 8);
    let root_dir_stats = book_stats
        .directories
        .iter()
        .find(|item| item.name == "第一章")
        .expect("缺少第一章统计");
    let nested_stats = book_stats
        .directories
        .iter()
        .find(|item| item.directory_id == nested_dir_id)
        .expect("缺少第一节统计");
    assert_eq!(nested_stats.word_count, 3);
    assert_eq!(nested_stats.document_count, 1);
    assert_eq!(root_dir_stats.word_count, 3);
    assert_eq!(root_dir_stats.document_count, 1);

    // 文档库统计：两本书均未上架（统计书 8 词 + 统计书二 5 词 = 13 词）
    let library_stats = state
        .with_session(stats_service::library_stats)
        .expect("文档库统计失败");
    assert_eq!(library_stats.book_count, 2);
    assert_eq!(library_stats.document_count, 3);
    assert_eq!(library_stats.word_count, 13);
    // 默认书架为空也会保留，未上架分组包含两本书
    assert_eq!(library_stats.shelves.len(), 2);
    let unshelved = library_stats
        .shelves
        .iter()
        .find(|item| item.shelf_id.is_none())
        .expect("缺少未上架分组统计");
    assert_eq!(unshelved.book_count, 2);
    assert_eq!(unshelved.word_count, 13);
    assert_eq!(other_book_id.is_empty(), false);

    // 书架统计（默认书架无书籍）
    let shelf_stats = state
        .with_session(|session| {
            let shelf_id = shelf_service::list_shelves(session)?.first().map(|s| s.id.clone());
            stats_service::shelf_stats(session, &shelf_id.unwrap_or_default())
        })
        .expect("书架统计失败");
    assert_eq!(shelf_stats.book_count, 0);
}

#[test]
fn gallery_and_inline_attachment_references_are_indexed() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let (doc_id, hashes) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "资源索引书")?;
            let document = document_service::create_document(
                session,
                &book.id,
                None,
                "图集与行内附件",
            )?;
            let inline_hash = "a".repeat(64);
            let gallery_hash_one = "b".repeat(64);
            let gallery_hash_two = "c".repeat(64);
            let content = json!({
                "type": "doc",
                "content": [
                    {
                        "type": "paragraph",
                        "content": [
                            { "type": "text", "text": "前" },
                            {
                                "type": "attachment",
                                "attrs": {
                                    "hash": inline_hash,
                                    "name": "行内附件.png",
                                    "mime": "image/png",
                                    "size": 10,
                                    "ext": "png",
                                    "scale": 1
                                }
                            },
                            { "type": "text", "text": "后" }
                        ]
                    },
                    {
                        "type": "gallery",
                        "attrs": {
                            "layout": "carousel",
                            "images": [
                                {
                                    "hash": gallery_hash_one,
                                    "name": "图集甲.png",
                                    "mime": "image/png",
                                    "size": 20,
                                    "ext": "png"
                                },
                                {
                                    "hash": gallery_hash_two,
                                    "name": "图集乙.png",
                                    "mime": "image/png",
                                    "size": 30,
                                    "ext": "png"
                                }
                            ]
                        }
                    }
                ]
            });
            document_service::save_document(session, &document.id, None, content)?;
            let hashes = session.index.document_asset_hashes(&document.id)?;
            Ok((document.id, hashes))
        })
        .expect("保存图集与行内附件文档失败");

    // 行内附件与图集内全部图片哈希均应写入文档附件引用索引
    let mut expected = vec!["a".repeat(64), "b".repeat(64), "c".repeat(64)];
    expected.sort();
    assert_eq!(hashes, expected);

    // 图集与附件属性不参与正文字数统计
    let doc_stats = state
        .with_session(|session| stats_service::document_stats(session, &doc_id))
        .expect("图集文档统计失败");
    assert_eq!(doc_stats.word_count, 2);
    assert_eq!(doc_stats.char_count, 2);
}

#[test]
fn keybindings_normalize_update_conflict_and_reset() {
    let dir = tempfile::tempdir().expect("创建临时目录失败");
    let state = crate::services::library_service::AppState::new(dir.path().join("recent.json"));
    let defaults = keybinding_service::list_keybindings(&state).expect("读取默认快捷键失败");
    assert_eq!(defaults.len(), keybinding_service::KEYBINDING_ACTIONS.len());
    assert_eq!(
        defaults.iter().find(|item| item.action == "bold").map(|item| item.keys.as_str()),
        Some("Mod-b")
    );

    // 键位规范化：修饰键顺序统一、别名归一化、主键小写
    assert_eq!(
        keybinding_service::normalize_keys("shift + ctrl + B").expect("规范化失败"),
        "Mod-Shift-b"
    );
    assert_eq!(
        keybinding_service::normalize_keys("alt+mod+enter").expect("规范化失败"),
        "Mod-Alt-enter"
    );
    assert_error_code(keybinding_service::normalize_keys(""), "validation");
    assert_error_code(keybinding_service::normalize_keys("Mod+Shift"), "validation");
    assert_error_code(keybinding_service::normalize_keys("Mod+NotAKey"), "validation");

    // 更新单个动作
    let updated = keybinding_service::update_keybindings(
        &state,
        vec![crate::domain::model::Keybinding {
            action: "bold".to_string(),
            keys: "ctrl+alt+b".to_string(),
        }],
    )
    .expect("更新快捷键失败");
    assert_eq!(
        updated.iter().find(|item| item.action == "bold").map(|item| item.keys.as_str()),
        Some("Mod-Alt-b")
    );
    // 未知动作拒绝
    assert_error_code(
        keybinding_service::update_keybindings(
            &state,
            vec![crate::domain::model::Keybinding {
                action: "unknown".to_string(),
                keys: "Mod-u".to_string(),
            }],
        ),
        "validation",
    );
    // 与其他动作键位冲突拒绝
    assert_error_code(
        keybinding_service::update_keybindings(
            &state,
            vec![crate::domain::model::Keybinding {
                action: "bold".to_string(),
                keys: "Mod-Shift-b".to_string(),
            }],
        ),
        "conflict",
    );
    // 重启后仍读取自定义配置
    let reloaded = keybinding_service::list_keybindings(&state).expect("读取失败");
    assert_eq!(
        reloaded.iter().find(|item| item.action == "bold").map(|item| item.keys.as_str()),
        Some("Mod-Alt-b")
    );
    // 再自定义第二个动作用于局部恢复测试
    keybinding_service::update_keybindings(
        &state,
        vec![crate::domain::model::Keybinding {
            action: "italic".to_string(),
            keys: "Mod-Alt-i".to_string(),
        }],
    )
    .expect("更新第二个快捷键失败");
    // 局部恢复 bold，保留 italic 自定义
    let partial = keybinding_service::reset_keybindings_for_actions(
        &state,
        vec!["bold".to_string()],
    )
    .expect("局部重置失败");
    assert_eq!(
        partial.iter().find(|item| item.action == "bold").map(|item| item.keys.as_str()),
        Some("Mod-b")
    );
    assert_eq!(
        partial.iter().find(|item| item.action == "italic").map(|item| item.keys.as_str()),
        Some("Mod-Alt-i")
    );
    assert!(state.keybindings_file().exists());
    // 局部恢复未知动作拒绝
    assert_error_code(
        keybinding_service::reset_keybindings_for_actions(
            &state,
            vec!["unknown".to_string()],
        ),
        "validation",
    );
    // 再局部恢复 italic，全部恢复默认后删除配置文件
    let partial_all = keybinding_service::reset_keybindings_for_actions(
        &state,
        vec!["italic".to_string()],
    )
    .expect("局部重置剩余动作失败");
    assert_eq!(
        partial_all.iter().find(|item| item.action == "italic").map(|item| item.keys.as_str()),
        Some("Mod-i")
    );
    assert!(!state.keybindings_file().exists());
    // 全量恢复默认
    let reset = keybinding_service::reset_keybindings(&state).expect("重置失败");
    assert_eq!(
        reset.iter().find(|item| item.action == "bold").map(|item| item.keys.as_str()),
        Some("Mod-b")
    );
    assert!(!state.keybindings_file().exists());
}

#[test]
fn default_shelf_can_be_renamed() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let default_shelf = state
        .with_session(shelf_service::list_shelves)
        .expect("列出书架失败")
        .into_iter()
        .next()
        .expect("新库应包含默认书架");
    let renamed = state
        .with_session(|session| {
            shelf_service::update_shelf(session, &default_shelf.id, Some("我的默认书架".to_string()))
        })
        .expect("重命名默认书架失败");
    assert_eq!(renamed.id, default_shelf.id);
    assert_eq!(renamed.name, "我的默认书架");
    let shelves = state
        .with_session(shelf_service::list_shelves)
        .expect("列出书架失败");
    assert_eq!(shelves[0].name, "我的默认书架");
    // 空名称应校验失败
    assert_error_code(
        state.with_session(|session| {
            shelf_service::update_shelf(session, &default_shelf.id, Some("   ".to_string()))
        }),
        "validation",
    );
}

#[test]
fn shortcut_words_crud_validation_and_persistence() {
    let dir = tempfile::tempdir().expect("创建临时目录失败");
    let state = crate::services::library_service::AppState::new(dir.path().join("recent.json"));
    let initial = shortcut_service::list_shortcut_words(&state).expect("读取快捷词失败");
    assert!(initial.is_empty());

    // 创建快捷词并支持多行内容
    let created = shortcut_service::create_shortcut_word(
        &state,
        " ;sig ",
        "此致\r\n敬礼",
        Some(" 署名 "),
        None,
        None,
    )
    .expect("创建快捷词失败");
    assert_eq!(created.trigger, ";sig");
    assert_eq!(created.content, "此致\n敬礼");
    assert_eq!(created.description, "署名");
    assert_eq!(created.kind, "text");
    assert_eq!(created.tool_action, "");
    let listed = shortcut_service::list_shortcut_words(&state).expect("读取快捷词失败");
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, created.id);

    // 重复触发词（忽略大小写）与非法输入应拒绝
    assert_error_code(
        shortcut_service::create_shortcut_word(&state, ";SIG", "另一段内容", None, None, None),
        "conflict",
    );
    assert_error_code(
        shortcut_service::create_shortcut_word(&state, "   ", "内容", None, None, None),
        "validation",
    );
    assert_error_code(
        shortcut_service::create_shortcut_word(&state, "包含 空格", "内容", None, None, None),
        "validation",
    );
    assert_error_code(
        shortcut_service::create_shortcut_word(&state, ";empty", "   ", None, None, None),
        "validation",
    );
    // 工具快捷词：允许空内容，必须指定受支持工具
    let tool_word = shortcut_service::create_shortcut_word(
        &state,
        ";h1",
        "",
        Some("一级标题"),
        Some("tool"),
        Some("heading1"),
    )
    .expect("创建工具快捷词失败");
    assert_eq!(tool_word.kind, "tool");
    assert_eq!(tool_word.tool_action, "heading1");
    assert_error_code(
        shortcut_service::create_shortcut_word(
            &state,
            ";bad",
            "",
            None,
            Some("tool"),
            Some("unknownTool"),
        ),
        "validation",
    );
    assert_error_code(
        shortcut_service::create_shortcut_word(&state, ";badkind", "内容", None, Some("weird"), None),
        "validation",
    );

    // 更新触发词与内容
    let second = shortcut_service::create_shortcut_word(&state, ";todo", "待办：", None, None, None)
        .expect("创建第二个快捷词失败");
    let updated = shortcut_service::update_shortcut_word(
        &state,
        &second.id,
        Some(";task"),
        Some("任务：{内容}"),
        Some("任务模板"),
        None,
        None,
    )
    .expect("更新快捷词失败");
    assert_eq!(updated.trigger, ";task");
    assert_eq!(updated.content, "任务：{内容}");
    // 更新为已存在触发词应冲突
    assert_error_code(
        shortcut_service::update_shortcut_word(&state, &second.id, Some(";sig"), None, None, None, None),
        "conflict",
    );
    // 更新为工具快捷词
    let updated_tool = shortcut_service::update_shortcut_word(
        &state,
        &second.id,
        None,
        None,
        None,
        Some("tool"),
        Some("bold"),
    )
    .expect("更新为工具快捷词失败");
    assert_eq!(updated_tool.kind, "tool");
    assert_eq!(updated_tool.tool_action, "bold");
    assert_eq!(updated_tool.content, "");

    // 删除快捷词并确认持久化
    shortcut_service::delete_shortcut_word(&state, &created.id).expect("删除快捷词失败");
    let remaining = shortcut_service::list_shortcut_words(&state).expect("读取快捷词失败");
    assert_eq!(remaining.len(), 2);
    assert!(remaining.iter().any(|item| item.id == second.id));
    assert!(remaining.iter().any(|item| item.id == tool_word.id));
    assert_error_code(
        shortcut_service::delete_shortcut_word(&state, &created.id),
        "not_found",
    );
}

#[test]
fn default_library_tracks_last_opened_and_auto_opens() {
    let (dir, state) = temp_state();
    let first_root = dir.path().join("first");
    let second_root = dir.path().join("second");
    let first_text = first_root.to_string_lossy().into_owned();
    let second_text = second_root.to_string_lossy().into_owned();

    // 创建文档库自动写入默认文档库
    library_service::create_library(&state, &first_text, "第一库").expect("创建第一库失败");
    let first_default = library_service::default_library(&state)
        .expect("读取默认库失败")
        .expect("默认库应存在");
    assert_eq!(first_default.root, first_text);
    assert_eq!(first_default.name, "第一库");
    assert!(state.default_library_file().exists());

    // 之后打开/创建其他文档库自动更新默认文档库
    library_service::close_library(&state).expect("关闭失败");
    library_service::create_library(&state, &second_text, "第二库").expect("创建第二库失败");
    let second_default = library_service::default_library(&state)
        .expect("读取默认库失败")
        .expect("默认库应存在");
    assert_eq!(second_default.root, second_text);

    // 手动设置默认文档库后，模拟重启自动打开默认库
    library_service::close_library(&state).expect("关闭失败");
    let selected = library_service::set_default_library(&state, &first_text)
        .expect("设置默认库失败");
    assert_eq!(selected.root, first_text);
    let restarted = AppState::new(dir.path().join("config").join("recent_libraries.json"));
    let auto_opened = library_service::default_open_library(&restarted)
        .expect("自动打开默认库失败")
        .expect("自动打开应返回文档库");
    assert_eq!(auto_opened.root, first_text);
    assert_eq!(auto_opened.library.name, "第一库");
    // 已有会话时再次调用直接返回当前会话
    let again = library_service::default_open_library(&restarted)
        .expect("再次读取默认库失败")
        .expect("当前会话应存在");
    assert_eq!(again.root, first_text);

    // 移除最近记录若包含默认文档库则同步清除默认标记
    library_service::remove_recent_libraries(&restarted, vec![first_text.clone()])
        .expect("移除最近记录失败");
    assert!(library_service::default_library(&restarted)
        .expect("读取默认库失败")
        .is_none());
    library_service::close_library(&restarted).expect("关闭失败");
    assert!(library_service::default_open_library(&restarted)
        .expect("无默认库时应正常返回")
        .is_none());

    // 显式清除默认文档库后持久记住禁用状态，不再回落最近记录
    library_service::set_default_library(&restarted, &second_text).expect("设置默认库失败");
    library_service::clear_default_library(&restarted).expect("清除默认库失败");
    assert!(restarted.default_library_file().exists());
    assert!(library_service::default_library(&restarted)
        .expect("读取默认库失败")
        .is_none());

    // 兼容旧版本：仅有最近列表、没有默认库配置文件时自动回落最近打开的首项
    let legacy_dir = dir.path().join("legacy");
    let legacy_root = legacy_dir.join("library");
    let legacy_text = legacy_root.to_string_lossy().into_owned();
    let legacy_state = AppState::new(legacy_dir.join("config").join("recent_libraries.json"));
    library_service::create_library(&legacy_state, &legacy_text, "旧版最近库")
        .expect("创建旧版兼容库失败");
    library_service::close_library(&legacy_state).expect("关闭旧版兼容库失败");
    fs::remove_file(legacy_state.default_library_file()).expect("移除默认配置文件失败");
    let fallback = library_service::default_library(&legacy_state)
        .expect("读取旧版回落默认库失败")
        .expect("旧版最近记录应回落为默认库");
    assert_eq!(fallback.root, legacy_text);
    assert_eq!(fallback.name, "旧版最近库");
    let legacy_opened = library_service::default_open_library(&legacy_state)
        .expect("自动打开旧版回落默认库失败")
        .expect("旧版回落默认库应可打开");
    assert_eq!(legacy_opened.root, legacy_text);
    library_service::close_library(&legacy_state).expect("关闭旧版兼容库失败");

    // 默认文档库目录失效时自动打开返回错误（供前端回退入口页）
    library_service::set_default_library(&restarted, &second_text).expect("设置默认库失败");
    library_service::close_library(&restarted).expect("关闭失败");
    crate::storage::atomic::remove_dir_all_retry(&second_root).expect("删除第二库目录失败");
    let reopened = library_service::default_open_library(&restarted);
    assert!(reopened.is_err(), "目录失效时自动打开应返回错误");
}

#[test]
fn book_covers_set_clear_and_validate() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let hash_front = "a".repeat(64);
    let hash_back = "b".repeat(64);
    let hash_spine = "c".repeat(64);
    state
        .with_session(|session| {
            let book = book_service::create_book(session, "书封测试书")?;
            assert!(book.cover_front.is_none() && book.cover_back.is_none() && book.cover_spine.is_none());
            // 设置正面、背面、侧面书封
            let front = book_service::set_book_cover(session, &book.id, "front", Some(hash_front.clone()))?;
            assert_eq!(front.cover_front.as_deref(), Some(hash_front.as_str()));
            let back = book_service::set_book_cover(session, &book.id, "back", Some(hash_back.clone()))?;
            assert_eq!(back.cover_back.as_deref(), Some(hash_back.as_str()));
            let spine = book_service::set_book_cover(session, &book.id, "spine", Some(hash_spine.clone()))?;
            assert_eq!(spine.cover_spine.as_deref(), Some(hash_spine.as_str()));
            // 重新加载持久化结果
            let loaded = session.store.load_book(&book.id)?;
            assert_eq!(loaded.cover_front.as_deref(), Some(hash_front.as_str()));
            assert_eq!(loaded.cover_back.as_deref(), Some(hash_back.as_str()));
            assert_eq!(loaded.cover_spine.as_deref(), Some(hash_spine.as_str()));
            // 空白字符串与 None 均可清除书封
            let cleared = book_service::set_book_cover(session, &book.id, "back", Some("   ".to_string()))?;
            assert!(cleared.cover_back.is_none());
            let cleared_spine = book_service::set_book_cover(session, &book.id, "spine", None)?;
            assert!(cleared_spine.cover_spine.is_none());
            assert_eq!(cleared_spine.cover_front.as_deref(), Some(hash_front.as_str()));
            // 未知位置与非法哈希应拒绝
            let bad_side = book_service::set_book_cover(session, &book.id, "top", None);
            assert!(bad_side.is_err());
            let bad_hash = book_service::set_book_cover(session, &book.id, "front", Some("xyz".to_string()));
            assert!(bad_hash.is_err());
            // 多行书籍介绍复用 description 字段
            let info = book_service::update_book(
                session,
                &book.id,
                Some("新书名".to_string()),
                Some("第一行介绍\n第二行介绍".to_string()),
            )?;
            assert_eq!(info.description, "第一行介绍\n第二行介绍");
            Ok(())
        })
        .expect("书封测试失败");

    // 旧版书籍 JSON 缺少书封字段时应兼容读取为 None
    let legacy: Book = serde_json::from_value(json!({
        "schema_version": 1,
        "id": "legacy-book-id",
        "name": "旧版书籍",
        "sort_order": 0,
        "description": "旧简介",
        "created_at": "2026-12-20T08:00:00",
        "updated_at": "2026-12-20T08:00:00"
    }))
    .expect("旧版书籍 JSON 应可反序列化");
    assert!(legacy.cover_front.is_none());
    assert!(legacy.cover_back.is_none());
    assert!(legacy.cover_spine.is_none());
}

#[test]
fn byte_range_resolution_supports_seek_requests() {
    use asset_service::{resolve_byte_range, ByteRange};
    assert_eq!(resolve_byte_range(None, 1000), ByteRange::Full);
    assert_eq!(resolve_byte_range(Some(""), 1000), ByteRange::Full);
    assert_eq!(resolve_byte_range(Some("items=0-10"), 1000), ByteRange::Full);
    assert_eq!(
        resolve_byte_range(Some("bytes=0-99"), 1000),
        ByteRange::Partial { start: 0, end: 99 }
    );
    assert_eq!(
        resolve_byte_range(Some("bytes=900-"), 1000),
        ByteRange::Partial { start: 900, end: 999 }
    );
    assert_eq!(
        resolve_byte_range(Some("bytes=-100"), 1000),
        ByteRange::Partial { start: 900, end: 999 }
    );
    assert_eq!(
        resolve_byte_range(Some("bytes=0-9999"), 1000),
        ByteRange::Partial { start: 0, end: 999 }
    );
    assert_eq!(
        resolve_byte_range(Some("bytes=1000-"), 1000),
        ByteRange::Unsatisfiable
    );
    assert_eq!(
        resolve_byte_range(Some("bytes=50-10"), 1000),
        ByteRange::Unsatisfiable
    );
    assert_eq!(
        resolve_byte_range(Some("bytes=-0"), 1000),
        ByteRange::Unsatisfiable
    );
    assert_eq!(
        resolve_byte_range(Some("bytes=0-0"), 0),
        ByteRange::Unsatisfiable
    );
    assert_eq!(
        resolve_byte_range(Some("bytes=abc"), 1000),
        ByteRange::Full
    );
}

#[test]
fn asset_import_bytes_and_local_image_preview() {
    use base64::Engine as _;
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let bytes = b"\x89PNG\r\n\x1a\nsilver-cover-crop-test-bytes".to_vec();
    state
        .with_session(|session| {
            let meta = asset_service::import_asset_bytes(
                session,
                bytes.clone(),
                "裁剪封面.png",
                "image/png",
                "png",
            )?;
            assert_eq!(meta.size, bytes.len() as u64);
            assert_eq!(meta.hash, blake3::hash(&bytes).to_hex().to_string());
            assert_eq!(meta.mime, "image/png");
            // 相同内容再次导入按哈希去重
            let duplicated = asset_service::import_asset_bytes(
                session,
                bytes.clone(),
                "另一封面.png",
                "image/png",
                "png",
            )?;
            assert_eq!(duplicated.hash, meta.hash);
            let (_, blob) = asset_service::asset_bytes(session, &meta.hash)?;
            assert_eq!(blob, bytes);
            // 支持带 data URL 前缀的 base64 导入
            let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
            let data_url = format!("data:image/png;base64,{encoded}");
            let from_data = asset_service::import_asset_data(
                session,
                &data_url,
                "data-cover.png",
                "image/png",
                "png",
            )?;
            assert_eq!(from_data.hash, meta.hash);
            // 非法数据与空字节拒绝
            assert!(asset_service::import_asset_data(
                session,
                "@@@not-base64@@@",
                "bad.png",
                "image/png",
                "png"
            )
            .is_err());
            assert!(asset_service::import_asset_bytes(
                session,
                Vec::new(),
                "empty.png",
                "image/png",
                "png"
            )
            .is_err());
            Ok(())
        })
        .expect("字节导入附件测试失败");

    // 本地图片预览返回 data URL，并拒绝非图片扩展名
    let preview_path = dir.path().join("preview.png");
    std::fs::write(&preview_path, &bytes).expect("写入预览测试图片失败");
    let data_url = asset_service::local_image_data_url(&preview_path.to_string_lossy())
        .expect("读取本地图片预览失败");
    assert!(data_url.starts_with("data:image/png;base64,"));
    let text_path = dir.path().join("note.txt");
    std::fs::write(&text_path, b"plain text").expect("写入非图片测试文件失败");
    assert!(asset_service::local_image_data_url(&text_path.to_string_lossy()).is_err());
}

#[test]
fn bitmap_layout_persists_and_indexes_bitmap_text_and_assets() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let layout_hash = "d".repeat(64);
    let (book_id, doc_id) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "位图书")?;
            let document =
                document_service::create_document(session, &book.id, None, "位图文档")?;
            let content = json!({
                "type": "doc",
                "content": [
                    {
                        "type": "bitmapMixedBlock",
                        "attrs": {
                            "block_id": "block-1",
                            "text_blocks": [
                                { "id": "t1", "start_row": 0, "start_col": 0, "text": "位图文本甲" },
                                { "id": "t2", "start_row": 1, "start_col": 2, "text": "bitmap words" }
                            ]
                        }
                    }
                ]
            });
            let layout = json!({
                "nodes": [
                    {
                        "block_id": "block-1",
                        "attachments": [
                            {
                                "hash": layout_hash,
                                "name": "位图附件甲.png",
                                "mime": "image/png",
                                "size": 12,
                                "ext": "png"
                            }
                        ]
                    }
                ]
            });
            let saved = document_service::save_document_with_layout(
                session,
                &document.id,
                Some(" 新标题 ".to_string()),
                content,
                Some(layout.clone()),
            )?;
            assert_eq!(saved.bitmap_layout, Some(layout));
            // 非对象位图布局应被拒绝
            let invalid = document_service::save_document_with_layout(
                session,
                &document.id,
                None,
                json!({ "type": "doc", "content": [{ "type": "paragraph" }] }),
                Some(json!(["非法布局"])),
            );
            assert_error_code(invalid, "validation");
            Ok((book.id, document.id))
        })
        .expect("保存位图布局文档失败");

    // 重新加载文档应保留位图布局字段与标题
    let loaded = state
        .with_session(|session| document_service::load_document(session, &doc_id))
        .expect("重新加载文档失败");
    assert_eq!(loaded.title, "新标题");
    let layout = loaded.bitmap_layout.expect("位图布局应保留");
    assert_eq!(layout["nodes"][0]["attachments"][0]["hash"], json!(layout_hash));

    // 旧文档 JSON 缺少 bitmap_layout 字段时应兼容为 None
    let legacy: crate::domain::model::Document = serde_json::from_value(json!({
        "schema_version": 1,
        "id": "legacy-doc-id",
        "book_id": book_id,
        "title": "旧文档",
        "content": { "type": "doc", "content": [{ "type": "paragraph" }] },
        "sort_order": 0,
        "created_at": "2026-12-20T08:00:00",
        "updated_at": "2026-12-20T08:00:00"
    }))
    .expect("旧文档 JSON 应可反序列化");
    assert!(legacy.bitmap_layout.is_none());

    // 索引统计应计入位图混合块文本：位图文本甲(5) + bitmap(1) + words(1) = 7 词
    let stats = state
        .with_session(|session| stats_service::document_stats(session, &doc_id))
        .expect("文档统计失败");
    assert_eq!(stats.word_count, 7);
    assert_eq!(stats.char_count, 16);
    let indexed = state
        .with_session(|session| {
            let documents = session.index.list_indexed_documents(&book_id)?;
            let hashes = session.index.document_asset_hashes(&doc_id)?;
            Ok((documents, hashes))
        })
        .expect("查询索引失败");
    let indexed_doc = indexed
        .0
        .iter()
        .find(|item| item.id == doc_id)
        .expect("缺少文档索引记录");
    assert_eq!(indexed_doc.word_count, 7);
    assert_eq!(indexed_doc.char_count, 16);
    assert!(indexed_doc.is_hypertext);
    assert_eq!(indexed.1, vec![layout_hash.clone()]);

    // 位图文本与位图布局附件名称均可被全文检索命中
    state
        .with_session(|session| {
            let text_hits =
                search_service::search_query(session, "位图文本甲", Some("documents"))?;
            assert_eq!(text_hits.len(), 1);
            assert_eq!(text_hits[0].id, doc_id);
            let name_hits =
                search_service::search_query(session, "位图附件甲", Some("documents"))?;
            assert_eq!(name_hits.len(), 1);
            assert_eq!(name_hits[0].id, doc_id);
            Ok(())
        })
        .expect("位图检索测试失败");
}

#[test]
fn rename_asset_updates_all_references_and_index_text() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    let bytes = b"\x89PNG\r\n\x1a\nrename-asset-test-bytes".to_vec();
    let asset = state
        .with_session(|session| {
            asset_service::import_asset_bytes(
                session,
                bytes.clone(),
                "旧名.png",
                "image/png",
                "png",
            )
        })
        .expect("导入测试附件失败");
    let hash = asset.hash.clone();
    let make_content = |name: &str| {
        json!({
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        {
                            "type": "attachment",
                            "attrs": {
                                "hash": hash,
                                "name": name,
                                "mime": "image/png",
                                "size": 1,
                                "ext": "png"
                            }
                        }
                    ]
                },
                {
                    "type": "gallery",
                    "attrs": {
                        "layout": "grid",
                        "images": [
                            {
                                "hash": hash,
                                "name": name,
                                "mime": "image/png",
                                "size": 1,
                                "ext": "png"
                            }
                        ]
                    }
                }
            ]
        })
    };
    let make_layout = |name: &str| {
        json!({
            "nodes": [
                {
                    "attachments": [
                        {
                            "hash": hash,
                            "name": name,
                            "mime": "image/png",
                            "size": 1,
                            "ext": "png"
                        }
                    ]
                }
            ]
        })
    };
    let (book_id, doc_id, note_id) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "重命名书")?;
            let document = document_service::create_document(session, &book.id, None, "引用文档")?;
            document_service::save_document_with_layout(
                session,
                &document.id,
                None,
                make_content("旧名.png"),
                Some(make_layout("旧名.png")),
            )?;
            // 文件链附件链项
            file_chain_service::add_attachment_item(session, &book.id, &hash, None)?;
            let note = note_service::create_note(session, "引用小记")?;
            note_service::save_note(session, &note.id, None, make_content("旧名.png"))?;
            Ok((book.id, document.id, note.id))
        })
        .expect("准备重命名引用数据失败");

    let renamed = state
        .with_session(|session| asset_service::rename_asset(session, &hash, "  新名.png  "))
        .expect("全局重命名附件失败");
    assert_eq!(renamed.original_name, "新名.png");
    assert_eq!(renamed.hash, hash);

    state
        .with_session(|session| {
            // 元数据已更新
            let info = asset_service::asset_info(session, &hash)?;
            assert_eq!(info.original_name, "新名.png");
            // 文档正文与位图布局中的名称均已更新
            let document = document_service::load_document(session, &doc_id)?;
            assert_eq!(document.content, make_content("新名.png"));
            assert_eq!(document.bitmap_layout, Some(make_layout("新名.png")));
            // 文件链附件链项的名称与标题均已更新
            let chain = file_chain_service::get_file_chain(session, &book_id)?;
            let item = chain
                .items
                .iter()
                .find(|item| item.kind == "attachment" && item.asset_hash.as_deref() == Some(hash.as_str()))
                .expect("缺少文件链附件项");
            assert_eq!(item.asset_name.as_deref(), Some("新名.png"));
            assert_eq!(item.title, "新名.png");
            // 小记正文名称已更新
            let note = note_service::load_note(session, &note_id)?;
            assert_eq!(note.content, make_content("新名.png"));
            // 索引文本刷新：新名可命中、旧名不再命中
            let new_doc_hits = search_service::search_query(session, "新名.png", Some("documents"))?;
            assert_eq!(new_doc_hits.len(), 1);
            let new_note_hits = search_service::search_query(session, "新名.png", Some("notes"))?;
            assert_eq!(new_note_hits.len(), 1);
            let old_doc_hits = search_service::search_query(session, "旧名.png", Some("documents"))?;
            assert!(old_doc_hits.is_empty());
            let old_note_hits = search_service::search_query(session, "旧名.png", Some("notes"))?;
            assert!(old_note_hits.is_empty());
            // 校验与未找到错误
            assert_error_code(
                asset_service::rename_asset(session, &hash, "   "),
                "validation",
            );
            assert_error_code(
                asset_service::rename_asset(session, &"f".repeat(64), "任意名.png"),
                "not_found",
            );
            Ok(())
        })
        .expect("校验重命名结果失败");
}

#[test]
fn gc_moves_unreferenced_assets_to_trash_and_restores() {
    let (dir, state) = temp_state();
    create_library_in(dir.path(), &state);
    // 准备 6 个被引用附件与 2 个未引用附件（其中一个无扩展名）
    let import = |state: &AppState, label: &str, ext: &str| -> crate::domain::model::AssetMeta {
        let bytes = format!("gc-test-bytes-{label}").into_bytes();
        let name = if ext.is_empty() {
            format!("{label}")
        } else {
            format!("{label}.{ext}")
        };
        state
            .with_session(|session| {
                asset_service::import_asset_bytes(session, bytes.clone(), &name, "image/png", ext)
            })
            .expect("导入 GC 测试附件失败")
    };
    let doc_asset = import(&state, "文档附件", "png");
    let gallery_asset = import(&state, "图集附件", "png");
    let bitmap_asset = import(&state, "位图附件", "png");
    let cover_asset = import(&state, "书封附件", "png");
    let note_asset = import(&state, "小记附件", "png");
    let chain_asset = import(&state, "文件链附件", "png");
    let trash_asset = import(&state, "未引用附件", "png");
    let trash_no_ext = import(&state, "无扩展名附件", "");

    let (_book_id, _doc_id) = state
        .with_session(|session| {
            let book = book_service::create_book(session, "回收测试书")?;
            book_service::set_book_cover(
                session,
                &book.id,
                "front",
                Some(cover_asset.hash.clone()),
            )?;
            let document = document_service::create_document(session, &book.id, None, "引用文档")?;
            let content = json!({
                "type": "doc",
                "content": [
                    {
                        "type": "paragraph",
                        "content": [
                            {
                                "type": "attachment",
                                "attrs": {
                                    "hash": doc_asset.hash,
                                    "name": doc_asset.original_name,
                                    "mime": doc_asset.mime,
                                    "size": doc_asset.size,
                                    "ext": doc_asset.ext
                                }
                            }
                        ]
                    },
                    {
                        "type": "gallery",
                        "attrs": {
                            "layout": "grid",
                            "images": [
                                {
                                    "hash": gallery_asset.hash,
                                    "name": gallery_asset.original_name,
                                    "mime": gallery_asset.mime,
                                    "size": gallery_asset.size,
                                    "ext": gallery_asset.ext
                                }
                            ]
                        }
                    }
                ]
            });
            let layout = json!({
                "nodes": [
                    {
                        "attachments": [
                            {
                                "hash": bitmap_asset.hash,
                                "name": bitmap_asset.original_name,
                                "mime": bitmap_asset.mime,
                                "size": bitmap_asset.size,
                                "ext": bitmap_asset.ext
                            }
                        ]
                    }
                ]
            });
            document_service::save_document_with_layout(
                session,
                &document.id,
                None,
                content,
                Some(layout),
            )?;
            file_chain_service::add_attachment_item(session, &book.id, &chain_asset.hash, None)?;
            let note = note_service::create_note(session, "引用小记")?;
            note_service::save_note(
                session,
                &note.id,
                None,
                json!({
                    "type": "doc",
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [
                                {
                                    "type": "attachment",
                                    "attrs": {
                                        "hash": note_asset.hash,
                                        "name": note_asset.original_name,
                                        "mime": note_asset.mime,
                                        "size": note_asset.size,
                                        "ext": note_asset.ext
                                    }
                                }
                            ]
                        }
                    ]
                }),
            )?;
            Ok((book.id, document.id))
        })
        .expect("准备 GC 引用数据失败");

    // 执行 GC：仅两个未引用附件进入隔离区
    let report = state
        .with_session(asset_service::gc_collect_unreferenced_assets)
        .expect("执行附件垃圾回收失败");
    assert_eq!(report.moved_count, 2);
    assert_eq!(report.kept_count, 6);
    assert_eq!(report.moved_bytes, trash_asset.size + trash_no_ext.size);
    assert!(!report.batch_id.is_empty());
    assert_eq!(report.moved.len(), 2);

    state
        .with_session(|session| {
            assert_eq!(session.index.asset_count()?, 6);
            // 未引用附件的元数据与二进制已移出 assets
            for moved in [&trash_asset, &trash_no_ext] {
                assert!(!session.store.paths().asset_meta_file(&moved.hash)?.exists());
                let blob = session.store.paths().asset_blob_file(&moved.hash, &moved.ext)?;
                assert!(!blob.exists());
            }
            // 被引用附件仍保留
            assert!(session.store.paths().asset_meta_file(&doc_asset.hash)?.exists());
            let doc_blob = session.store.paths().asset_blob_file(&doc_asset.hash, &doc_asset.ext)?;
            assert!(doc_blob.exists());
            // 隔离区中可见两个条目，按原名称排序
            let trashed = asset_service::list_trashed_assets(session)?;
            assert_eq!(trashed.len(), 2);
            assert!(trashed.iter().all(|entry| entry.batch_id == report.batch_id));
            assert!(trashed.windows(2).all(|pair| pair[0].original_name <= pair[1].original_name));
            let first = trashed
                .iter()
                .find(|entry| entry.hash == trash_asset.hash)
                .expect("隔离区缺少已回收附件");
            assert_eq!(first.original_name, trash_asset.original_name);
            assert_eq!(first.ext, "png");
            let second = trashed
                .iter()
                .find(|entry| entry.hash == trash_no_ext.hash)
                .expect("隔离区缺少无扩展名附件");
            assert_eq!(second.ext, "");
            // 隔离区批次目录中元数据与二进制文件名正确
            let batch_dir = session.store.paths().trash_assets_dir().join(&report.batch_id);
            assert!(batch_dir.join(format!("{}.json", trash_asset.hash)).is_file());
            assert!(batch_dir.join(format!("{}.png", trash_asset.hash)).is_file());
            assert!(batch_dir.join(format!("{}.json", trash_no_ext.hash)).is_file());
            assert!(batch_dir.join(&trash_no_ext.hash).is_file());
            Ok(())
        })
        .expect("检查 GC 结果失败");

    // 恢复两个附件后文件与索引恢复，批次目录被清理
    state
        .with_session(|session| {
            let restored = asset_service::restore_trashed_asset(
                session,
                &report.batch_id,
                &trash_asset.hash,
            )?;
            assert_eq!(restored, trash_asset);
            assert_eq!(session.index.asset_count()?, 7);
            let blob_path = session.store.paths().asset_blob_file(&trash_asset.hash, &trash_asset.ext)?;
            assert!(blob_path.is_file());
            let restored_no_ext = asset_service::restore_trashed_asset(
                session,
                &report.batch_id,
                &trash_no_ext.hash,
            )?;
            assert_eq!(restored_no_ext, trash_no_ext);
            let no_ext_blob = session.store.paths().asset_blob_file(&trash_no_ext.hash, "")?;
            assert!(no_ext_blob.is_file());
            assert_eq!(session.index.asset_count()?, 8);
            assert!(asset_service::list_trashed_assets(session)?.is_empty());
            let batch_dir = session.store.paths().trash_assets_dir().join(&report.batch_id);
            assert!(!batch_dir.exists());
            // 恢复不存在的附件返回未找到
            assert_error_code(
                asset_service::restore_trashed_asset(session, &report.batch_id, &trash_asset.hash),
                "not_found",
            );
            Ok(())
        })
        .expect("恢复隔离区附件失败");

    // 再次 GC：恢复后仍未引用，重新进入隔离区
    let second_report = state
        .with_session(asset_service::gc_collect_unreferenced_assets)
        .expect("二次附件垃圾回收失败");
    assert_eq!(second_report.moved_count, 2);
    assert_ne!(second_report.batch_id, report.batch_id);

    // 恢复后重复导入场景：已存在同哈希附件时直接清理隔离区副本并返回现有元数据
    let reimported = state
        .with_session(|session| {
            asset_service::import_asset_bytes(
                session,
                "gc-test-bytes-未引用附件".as_bytes().to_vec(),
                "重新导入.png",
                "image/png",
                "png",
            )
        })
        .expect("重复导入附件失败");
    assert_eq!(reimported.hash, trash_asset.hash);
    state
        .with_session(|session| {
            let restored = asset_service::restore_trashed_asset(
                session,
                &second_report.batch_id,
                &trash_asset.hash,
            )?;
            assert_eq!(restored.original_name, "重新导入.png");
            assert_eq!(restored.hash, trash_asset.hash);
            let trashed = asset_service::list_trashed_assets(session)?;
            assert_eq!(trashed.len(), 1);
            assert_eq!(trashed[0].hash, trash_no_ext.hash);
            // 清空隔离区：返回清理条目数并重建空目录
            let removed = asset_service::clear_trash(session)?;
            assert_eq!(removed, 1);
            assert!(asset_service::list_trashed_assets(session)?.is_empty());
            let trash_root = session.store.paths().trash_assets_dir();
            assert!(trash_root.is_dir());
            assert_eq!(fs::read_dir(&trash_root).expect("读取隔离区目录失败").count(), 0);
            Ok(())
        })
        .expect("重复导入与清空隔离区测试失败");
}

#[test]
fn open_library_auto_gc_moves_unreferenced_assets_to_trash() {
    let (dir, state) = temp_state();
    let info = create_library_in(dir.path(), &state);
    let orphan = state
        .with_session(|session| {
            asset_service::import_asset_bytes(
                session,
                b"auto-gc-orphan-bytes".to_vec(),
                "孤儿附件.png",
                "image/png",
                "png",
            )
        })
        .expect("导入未引用附件失败");
    library_service::close_library(&state).expect("关闭文档库失败");

    // 重新打开已有文档库时自动回收未引用附件，不阻断打开
    library_service::open_library(&state, &info.root).expect("重新打开文档库失败");
    state
        .with_session(|session| {
            assert_eq!(session.index.asset_count()?, 0);
            let trashed = asset_service::list_trashed_assets(session)?;
            assert_eq!(trashed.len(), 1);
            assert_eq!(trashed[0].hash, orphan.hash);
            assert_eq!(trashed[0].original_name, "孤儿附件.png");
            Ok(())
        })
        .expect("检查自动回收结果失败");
}
