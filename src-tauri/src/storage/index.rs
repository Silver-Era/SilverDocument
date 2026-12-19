use crate::domain::model::{AssetMeta, Book, Document, Note};
use crate::domain::validation::validate_hash;
use crate::infra::error::AppError;
use crate::storage::file_store::FileStore;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

// 索引结构版本
pub const INDEX_SCHEMA_VERSION: u32 = 1;

// 元数据键名
const META_INDEX_SCHEMA_VERSION: &str = "index_schema_version";
const META_LIBRARY_ID: &str = "library_id";
const META_REBUILT_AT: &str = "rebuilt_at";

// 索引重建统计
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IndexStats {
    pub library_id: String,
    pub book_count: usize,
    pub document_count: usize,
    pub note_count: usize,
    pub asset_count: usize,
}

// SQLite 派生索引存储
pub struct IndexStore {
    conn: Connection,
}

impl IndexStore {
    // 打开或创建磁盘索引
    pub fn open(path: &Path) -> Result<Self, AppError> {
        // 确保索引所在目录存在
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|err| AppError::io(parent, err))?;
        }
        let conn = Connection::open(path).map_err(|err| {
            AppError::database(format!("打开索引失败（{}）：{err}", path.display()))
        })?;
        let store = Self { conn };
        store.configure()?;
        store.initialize_schema()?;
        Ok(store)
    }

    // 打开内存索引（用于测试与临时计算）
    pub fn open_in_memory() -> Result<Self, AppError> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        let store = Self { conn };
        store.configure()?;
        store.initialize_schema()?;
        Ok(store)
    }

    // 配置 SQLite 运行参数
    fn configure(&self) -> Result<(), AppError> {
        self.conn
            .execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")
            .map_err(db_err)
    }

    // 初始化索引表结构
    pub fn initialize_schema(&self) -> Result<(), AppError> {
        self.conn
            .execute_batch(
                "
                CREATE TABLE IF NOT EXISTS meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS books (
                    id TEXT PRIMARY KEY,
                    parent_id TEXT,
                    name TEXT NOT NULL,
                    sort_order INTEGER NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_books_parent_sort
                    ON books(parent_id, sort_order, id);
                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY,
                    book_id TEXT NOT NULL,
                    parent_node_id TEXT,
                    title TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_documents_book
                    ON documents(book_id, id);
                CREATE TABLE IF NOT EXISTS notes (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS assets (
                    hash TEXT PRIMARY KEY,
                    size INTEGER NOT NULL,
                    mime TEXT NOT NULL,
                    original_name TEXT NOT NULL,
                    ext TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS document_assets (
                    document_id TEXT NOT NULL,
                    asset_hash TEXT NOT NULL,
                    PRIMARY KEY (document_id, asset_hash)
                );
                CREATE INDEX IF NOT EXISTS idx_document_assets_hash
                    ON document_assets(asset_hash);
                ",
            )
            .map_err(db_err)
    }

    // 读取元数据值
    pub fn meta_get(&self, key: &str) -> Result<Option<String>, AppError> {
        self.conn
            .query_row(
                "SELECT value FROM meta WHERE key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(db_err)
    }

    // 写入元数据值
    pub fn meta_set(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.conn
            .execute(
                "INSERT INTO meta (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 判断索引是否与指定文档库和当前索引版本匹配
    pub fn is_current_for(&self, library_id: &str) -> Result<bool, AppError> {
        let version = self.meta_get(META_INDEX_SCHEMA_VERSION)?;
        let stored_library_id = self.meta_get(META_LIBRARY_ID)?;
        // 版本与文档库标识均需一致
        let expected_version = INDEX_SCHEMA_VERSION.to_string();
        Ok(version.as_deref() == Some(expected_version.as_str())
            && stored_library_id.as_deref() == Some(library_id))
    }

    // 写入书籍索引
    pub fn upsert_book(&mut self, book: &Book) -> Result<(), AppError> {
        self.conn
            .execute(
                "INSERT INTO books (id, parent_id, name, sort_order, description, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                    parent_id = excluded.parent_id,
                    name = excluded.name,
                    sort_order = excluded.sort_order,
                    description = excluded.description,
                    created_at = excluded.created_at,
                    updated_at = excluded.updated_at",
                params![
                    book.id,
                    book.parent_id,
                    book.name,
                    book.sort_order,
                    book.description,
                    book.created_at,
                    book.updated_at
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 删除书籍索引及其文档索引
    pub fn remove_book(&mut self, book_id: &str) -> Result<(), AppError> {
        let tx = self.conn.transaction().map_err(db_err)?;
        tx.execute(
            "DELETE FROM document_assets WHERE document_id IN (SELECT id FROM documents WHERE book_id = ?1)",
            params![book_id],
        )
        .map_err(db_err)?;
        tx.execute("DELETE FROM documents WHERE book_id = ?1", params![book_id])
            .map_err(db_err)?;
        tx.execute("DELETE FROM books WHERE id = ?1", params![book_id])
            .map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(())
    }

    // 写入文档索引及附件引用
    pub fn upsert_document(&mut self, document: &Document) -> Result<(), AppError> {
        let tx = self.conn.transaction().map_err(db_err)?;
        upsert_document_in_tx(&tx, document)?;
        tx.commit().map_err(db_err)?;
        Ok(())
    }

    // 删除文档索引及附件引用
    pub fn remove_document(&mut self, document_id: &str) -> Result<(), AppError> {
        let tx = self.conn.transaction().map_err(db_err)?;
        tx.execute(
            "DELETE FROM document_assets WHERE document_id = ?1",
            params![document_id],
        )
        .map_err(db_err)?;
        tx.execute("DELETE FROM documents WHERE id = ?1", params![document_id])
            .map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(())
    }

    // 写入小记索引
    pub fn upsert_note(&mut self, note: &Note) -> Result<(), AppError> {
        self.conn
            .execute(
                "INSERT INTO notes (id, title, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    created_at = excluded.created_at,
                    updated_at = excluded.updated_at",
                params![note.id, note.title, note.created_at, note.updated_at],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 删除小记索引
    pub fn remove_note(&mut self, note_id: &str) -> Result<(), AppError> {
        self.conn
            .execute("DELETE FROM notes WHERE id = ?1", params![note_id])
            .map_err(db_err)?;
        Ok(())
    }

    // 写入附件索引
    pub fn upsert_asset(&mut self, meta: &AssetMeta) -> Result<(), AppError> {
        self.conn
            .execute(
                "INSERT INTO assets (hash, size, mime, original_name, ext, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(hash) DO UPDATE SET
                    size = excluded.size,
                    mime = excluded.mime,
                    original_name = excluded.original_name,
                    ext = excluded.ext,
                    created_at = excluded.created_at",
                params![
                    meta.hash,
                    meta.size as i64,
                    meta.mime,
                    meta.original_name,
                    meta.ext,
                    meta.created_at
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 删除附件索引
    pub fn remove_asset(&mut self, hash: &str) -> Result<(), AppError> {
        self.conn
            .execute("DELETE FROM assets WHERE hash = ?1", params![hash])
            .map_err(db_err)?;
        Ok(())
    }

    // 从文件真源全量重建索引
    pub fn rebuild_from_files(&mut self, store: &FileStore) -> Result<IndexStats, AppError> {
        let library = store.open_library()?;
        let books = store.list_books()?;
        let notes = store.list_notes()?;
        let assets = store.list_asset_meta()?;

        // 提前收集各书籍文档，避免在事务中混入文件读取
        let mut book_documents = Vec::with_capacity(books.len());
        for book in &books {
            book_documents.push((book, store.list_documents(&book.id)?));
        }

        let tx = self.conn.transaction().map_err(db_err)?;
        clear_tables(&tx)?;

        for book in &books {
            insert_book_in_tx(&tx, book)?;
        }
        let mut document_count = 0usize;
        for (_book, documents) in &book_documents {
            for document in documents {
                upsert_document_in_tx(&tx, document)?;
                document_count += 1;
            }
        }
        for note in &notes {
            insert_note_in_tx(&tx, note)?;
        }
        for asset in &assets {
            insert_asset_in_tx(&tx, asset)?;
        }

        // 写入索引元数据
        set_meta_in_tx(
            &tx,
            META_INDEX_SCHEMA_VERSION,
            &INDEX_SCHEMA_VERSION.to_string(),
        )?;
        set_meta_in_tx(&tx, META_LIBRARY_ID, &library.id)?;
        set_meta_in_tx(&tx, META_REBUILT_AT, &crate::infra::time::now_iso8601())?;
        tx.commit().map_err(db_err)?;

        Ok(IndexStats {
            library_id: library.id,
            book_count: books.len(),
            document_count,
            note_count: notes.len(),
            asset_count: assets.len(),
        })
    }

    // 获取索引中的书籍数量
    pub fn book_count(&self) -> Result<usize, AppError> {
        self.count_table("books")
    }

    // 获取索引中的文档数量
    pub fn document_count(&self) -> Result<usize, AppError> {
        self.count_table("documents")
    }

    // 获取索引中的小记数量
    pub fn note_count(&self) -> Result<usize, AppError> {
        self.count_table("notes")
    }

    // 获取索引中的附件数量
    pub fn asset_count(&self) -> Result<usize, AppError> {
        self.count_table("assets")
    }

    // 统计指定表行数
    fn count_table(&self, table: &str) -> Result<usize, AppError> {
        // 表名来自内部常量白名单
        let sql = match table {
            "books" => "SELECT COUNT(*) FROM books",
            "documents" => "SELECT COUNT(*) FROM documents",
            "notes" => "SELECT COUNT(*) FROM notes",
            "assets" => "SELECT COUNT(*) FROM assets",
            _ => {
                return Err(AppError::database(format!(
                    "未知统计表：{table}"
                )))
            }
        };
        let count: i64 = self
            .conn
            .query_row(sql, [], |row| row.get(0))
            .map_err(db_err)?;
        Ok(count.max(0) as usize)
    }

    // 查询文档所属书籍 ID
    pub fn document_book_id(&self, document_id: &str) -> Result<Option<String>, AppError> {
        self.conn
            .query_row(
                "SELECT book_id FROM documents WHERE id = ?1",
                params![document_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(db_err)
    }

    // 查询文档引用的附件哈希
    pub fn document_asset_hashes(&self, document_id: &str) -> Result<Vec<String>, AppError> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT asset_hash FROM document_assets WHERE document_id = ?1 ORDER BY asset_hash",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![document_id], |row| row.get::<_, String>(0))
            .map_err(db_err)?;
        let mut hashes = Vec::new();
        for row in rows {
            hashes.push(row.map_err(db_err)?);
        }
        Ok(hashes)
    }

    // 查询引用指定附件的文档 ID
    pub fn document_ids_by_asset(&self, asset_hash: &str) -> Result<Vec<String>, AppError> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT document_id FROM document_assets WHERE asset_hash = ?1 ORDER BY document_id",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![asset_hash], |row| row.get::<_, String>(0))
            .map_err(db_err)?;
        let mut ids = Vec::new();
        for row in rows {
            ids.push(row.map_err(db_err)?);
        }
        Ok(ids)
    }
}

// 将 rusqlite 错误映射为统一应用错误
fn db_err(err: rusqlite::Error) -> AppError {
    AppError::database(err.to_string())
}

// 清空全部索引业务表
fn clear_tables(tx: &Transaction<'_>) -> Result<(), AppError> {
    tx.execute("DELETE FROM document_assets", [])
        .map_err(db_err)?;
    tx.execute("DELETE FROM documents", []).map_err(db_err)?;
    tx.execute("DELETE FROM books", []).map_err(db_err)?;
    tx.execute("DELETE FROM notes", []).map_err(db_err)?;
    tx.execute("DELETE FROM assets", []).map_err(db_err)?;
    Ok(())
}

// 在事务中写入元数据
fn set_meta_in_tx(tx: &Transaction<'_>, key: &str, value: &str) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(db_err)?;
    Ok(())
}

// 在事务中写入书籍索引
fn insert_book_in_tx(tx: &Transaction<'_>, book: &Book) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO books (id, parent_id, name, sort_order, description, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
            parent_id = excluded.parent_id,
            name = excluded.name,
            sort_order = excluded.sort_order,
            description = excluded.description,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at",
        params![
            book.id,
            book.parent_id,
            book.name,
            book.sort_order,
            book.description,
            book.created_at,
            book.updated_at
        ],
    )
    .map_err(db_err)?;
    Ok(())
}

// 在事务中写入文档索引及附件引用
fn upsert_document_in_tx(tx: &Transaction<'_>, document: &Document) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO documents (id, book_id, parent_node_id, title, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
            book_id = excluded.book_id,
            parent_node_id = excluded.parent_node_id,
            title = excluded.title,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at",
        params![
            document.id,
            document.book_id,
            document.parent_node_id,
            document.title,
            document.created_at,
            document.updated_at
        ],
    )
    .map_err(db_err)?;
    tx.execute(
        "DELETE FROM document_assets WHERE document_id = ?1",
        params![document.id],
    )
    .map_err(db_err)?;
    for hash in extract_asset_hashes(&document.content) {
        tx.execute(
            "INSERT OR IGNORE INTO document_assets (document_id, asset_hash) VALUES (?1, ?2)",
            params![document.id, hash],
        )
        .map_err(db_err)?;
    }
    Ok(())
}

// 在事务中写入小记索引
fn insert_note_in_tx(tx: &Transaction<'_>, note: &Note) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO notes (id, title, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at",
        params![note.id, note.title, note.created_at, note.updated_at],
    )
    .map_err(db_err)?;
    Ok(())
}

// 在事务中写入附件索引
fn insert_asset_in_tx(tx: &Transaction<'_>, meta: &AssetMeta) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO assets (hash, size, mime, original_name, ext, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(hash) DO UPDATE SET
            size = excluded.size,
            mime = excluded.mime,
            original_name = excluded.original_name,
            ext = excluded.ext,
            created_at = excluded.created_at",
        params![
            meta.hash,
            meta.size as i64,
            meta.mime,
            meta.original_name,
            meta.ext,
            meta.created_at
        ],
    )
    .map_err(db_err)?;
    Ok(())
}

// 从 ProseMirror 正文递归提取附件哈希
fn extract_asset_hashes(content: &Value) -> Vec<String> {
    let mut hashes = BTreeSet::new();
    collect_asset_hashes(content, &mut hashes);
    hashes.into_iter().collect()
}

// 递归遍历 JSON 查找 attrs.hash
fn collect_asset_hashes(value: &Value, out: &mut BTreeSet<String>) {
    match value {
        Value::Object(map) => {
            // 节点 attrs 中的合法哈希视为附件引用
            if let Some(attrs) = map.get("attrs").and_then(Value::as_object) {
                if let Some(hash) = attrs.get("hash").and_then(Value::as_str) {
                    if validate_hash(hash).is_ok() {
                        out.insert(hash.to_string());
                    }
                }
            }
            for child in map.values() {
                collect_asset_hashes(child, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_asset_hashes(item, out);
            }
        }
        _ => {}
    }
}
