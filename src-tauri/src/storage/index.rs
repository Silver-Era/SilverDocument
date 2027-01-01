use crate::domain::content::{count_content, is_hypertext_content};
use crate::domain::model::{AssetMeta, Book, Bookshelf, Directory, Document, Note};
use crate::domain::validation::validate_hash;
use crate::infra::error::AppError;
use crate::storage::file_store::FileStore;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

// 索引结构版本（6：文档索引包含位图布局附件名称与哈希引用）
pub const INDEX_SCHEMA_VERSION: u32 = 6;

// 元数据键名
const META_INDEX_SCHEMA_VERSION: &str = "index_schema_version";
const META_LIBRARY_ID: &str = "library_id";
const META_REBUILT_AT: &str = "rebuilt_at";

// 索引重建统计
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IndexStats {
    pub library_id: String,
    pub shelf_count: usize,
    pub book_count: usize,
    pub directory_count: usize,
    pub document_count: usize,
    pub note_count: usize,
    pub asset_count: usize,
}

// 检索命中记录
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SearchRecord {
    pub kind: String,
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub book_id: Option<String>,
    pub updated_at: String,
}

// 文档索引记录（含摘要、字数统计与超文本标记，避免读取正文）
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndexedDocument {
    pub id: String,
    pub book_id: String,
    pub directory_id: Option<String>,
    pub title: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    pub word_count: u64,
    pub char_count: u64,
    pub is_hypertext: bool,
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
        store.prepare_schema()?;
        Ok(store)
    }

    // 打开内存索引（用于测试与临时计算）
    pub fn open_in_memory() -> Result<Self, AppError> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        let store = Self { conn };
        store.configure()?;
        store.prepare_schema()?;
        Ok(store)
    }

    // 初始化或升级索引表结构
    fn prepare_schema(&self) -> Result<(), AppError> {
        self.initialize_schema()?;
        let stored_version = self.meta_get(META_INDEX_SCHEMA_VERSION)?;
        let documents_ready = self.table_has_column("documents", "content_text")?
            && self.table_has_column("documents", "directory_id")?
            && self.table_has_column("documents", "word_count")?
            && self.table_has_column("documents", "char_count")?
            && self.table_has_column("documents", "is_hypertext")?;
        let notes_ready = self.table_has_column("notes", "content_text")?;
        let shelves_ready = self.table_exists("shelves")?
            && self.table_has_column("books", "shelf_id")?;
        let expected_version = INDEX_SCHEMA_VERSION.to_string();
        let version_matches = stored_version.as_deref() == Some(expected_version.as_str());
        // 旧版结构或缺少新列时整体重建索引表（索引为派生数据，可直接丢弃）
        if !documents_ready
            || !notes_ready
            || !shelves_ready
            || (!version_matches && stored_version.is_some())
        {
            self.conn
                .execute_batch(
                    "DROP TABLE IF EXISTS document_assets;
                     DROP TABLE IF EXISTS documents;
                     DROP TABLE IF EXISTS directories;
                     DROP TABLE IF EXISTS notes;
                     DROP TABLE IF EXISTS assets;
                     DROP TABLE IF EXISTS books;
                     DROP TABLE IF EXISTS shelves;
                     DROP TABLE IF EXISTS meta;",
                )
                .map_err(db_err)?;
            self.initialize_schema()?;
        }
        // 旧索引重建完成后再创建依赖新列的索引
        self.conn
            .execute_batch(
                "CREATE INDEX IF NOT EXISTS idx_books_shelf_sort
                    ON books(shelf_id, sort_order, id);",
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 判断表是否存在
    fn table_exists(&self, table: &str) -> Result<bool, AppError> {
        let count: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                params![table],
                |row| row.get(0),
            )
            .map_err(db_err)?;
        Ok(count > 0)
    }

    // 判断表是否包含指定列
    fn table_has_column(&self, table: &str, column: &str) -> Result<bool, AppError> {
        let sql = match table {
            "documents" => "PRAGMA table_info(documents)",
            "notes" => "PRAGMA table_info(notes)",
            "directories" => "PRAGMA table_info(directories)",
            "books" => "PRAGMA table_info(books)",
            _ => return Ok(false),
        };
        let mut stmt = self.conn.prepare(sql).map_err(db_err)?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(db_err)?;
        for name in rows {
            if name.map_err(db_err)? == column {
                return Ok(true);
            }
        }
        Ok(false)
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
                CREATE TABLE IF NOT EXISTS shelves (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    sort_order INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_shelves_sort
                    ON shelves(sort_order, id);
                CREATE TABLE IF NOT EXISTS books (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    shelf_id TEXT,
                    sort_order INTEGER NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS directories (
                    id TEXT PRIMARY KEY,
                    book_id TEXT NOT NULL,
                    parent_id TEXT,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_directories_book_parent
                    ON directories(book_id, parent_id, sort_order, id);
                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY,
                    book_id TEXT NOT NULL,
                    directory_id TEXT,
                    title TEXT NOT NULL,
                    content_text TEXT NOT NULL DEFAULT '',
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    word_count INTEGER NOT NULL DEFAULT 0,
                    char_count INTEGER NOT NULL DEFAULT 0,
                    is_hypertext INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_documents_book
                    ON documents(book_id, directory_id, sort_order, id);
                CREATE TABLE IF NOT EXISTS notes (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    content_text TEXT NOT NULL DEFAULT '',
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

    // 写入书架索引
    pub fn upsert_shelf(&mut self, shelf: &Bookshelf) -> Result<(), AppError> {
        self.conn
            .execute(
                "INSERT INTO shelves (id, name, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    sort_order = excluded.sort_order,
                    created_at = excluded.created_at,
                    updated_at = excluded.updated_at",
                params![
                    shelf.id,
                    shelf.name,
                    shelf.sort_order,
                    shelf.created_at,
                    shelf.updated_at
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 删除书架索引
    pub fn remove_shelf(&mut self, shelf_id: &str) -> Result<(), AppError> {
        self.conn
            .execute("DELETE FROM shelves WHERE id = ?1", params![shelf_id])
            .map_err(db_err)?;
        Ok(())
    }

    // 写入书籍索引
    pub fn upsert_book(&mut self, book: &Book) -> Result<(), AppError> {
        self.conn
            .execute(
                "INSERT INTO books (id, name, shelf_id, sort_order, description, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    shelf_id = excluded.shelf_id,
                    sort_order = excluded.sort_order,
                    description = excluded.description,
                    created_at = excluded.created_at,
                    updated_at = excluded.updated_at",
                params![
                    book.id,
                    book.name,
                    book.shelf_id,
                    book.sort_order,
                    book.description,
                    book.created_at,
                    book.updated_at
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 删除书籍索引及其目录与文档索引
    pub fn remove_book(&mut self, book_id: &str) -> Result<(), AppError> {
        let tx = self.conn.transaction().map_err(db_err)?;
        tx.execute(
            "DELETE FROM document_assets WHERE document_id IN (SELECT id FROM documents WHERE book_id = ?1)",
            params![book_id],
        )
        .map_err(db_err)?;
        tx.execute("DELETE FROM documents WHERE book_id = ?1", params![book_id])
            .map_err(db_err)?;
        tx.execute("DELETE FROM directories WHERE book_id = ?1", params![book_id])
            .map_err(db_err)?;
        tx.execute("DELETE FROM books WHERE id = ?1", params![book_id])
            .map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(())
    }

    // 写入目录索引
    pub fn upsert_directory(&mut self, directory: &Directory) -> Result<(), AppError> {
        self.conn
            .execute(
                "INSERT INTO directories (id, book_id, parent_id, name, description, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(id) DO UPDATE SET
                    book_id = excluded.book_id,
                    parent_id = excluded.parent_id,
                    name = excluded.name,
                    description = excluded.description,
                    sort_order = excluded.sort_order,
                    created_at = excluded.created_at,
                    updated_at = excluded.updated_at",
                params![
                    directory.id,
                    directory.book_id,
                    directory.parent_id,
                    directory.name,
                    directory.description,
                    directory.sort_order,
                    directory.created_at,
                    directory.updated_at
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 删除目录索引
    pub fn remove_directory(&mut self, directory_id: &str) -> Result<(), AppError> {
        self.conn
            .execute(
                "DELETE FROM directories WHERE id = ?1",
                params![directory_id],
            )
            .map_err(db_err)?;
        Ok(())
    }

    // 查询目录所属书籍 ID
    pub fn directory_book_id(&self, directory_id: &str) -> Result<Option<String>, AppError> {
        self.conn
            .query_row(
                "SELECT book_id FROM directories WHERE id = ?1",
                params![directory_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(db_err)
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
                "INSERT INTO notes (id, title, content_text, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    content_text = excluded.content_text,
                    created_at = excluded.created_at,
                    updated_at = excluded.updated_at",
                params![
                    note.id,
                    note.title,
                    extract_plain_text(&note.content),
                    note.created_at,
                    note.updated_at
                ],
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
        let shelves = store.list_shelves()?;
        let books = store.list_books()?;
        let notes = store.list_notes()?;
        let assets = store.list_asset_meta()?;

        // 提前收集各书籍目录与文档，避免在事务中混入文件读取
        let mut book_directories = Vec::with_capacity(books.len());
        let mut book_documents = Vec::with_capacity(books.len());
        for book in &books {
            book_directories.push((book, store.list_directories(&book.id)?));
            book_documents.push((book, store.list_documents(&book.id)?));
        }

        let tx = self.conn.transaction().map_err(db_err)?;
        clear_tables(&tx)?;

        for shelf in &shelves {
            insert_shelf_in_tx(&tx, shelf)?;
        }
        for book in &books {
            insert_book_in_tx(&tx, book)?;
        }
        let mut directory_count = 0usize;
        for (_book, directories) in &book_directories {
            for directory in directories {
                insert_directory_in_tx(&tx, directory)?;
                directory_count += 1;
            }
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
            shelf_count: shelves.len(),
            book_count: books.len(),
            directory_count,
            document_count,
            note_count: notes.len(),
            asset_count: assets.len(),
        })
    }

    // 获取索引中的书架数量
    pub fn shelf_count(&self) -> Result<usize, AppError> {
        self.count_table("shelves")
    }

    // 获取索引中的书籍数量
    pub fn book_count(&self) -> Result<usize, AppError> {
        self.count_table("books")
    }

    // 获取索引中的目录数量
    pub fn directory_count(&self) -> Result<usize, AppError> {
        self.count_table("directories")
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
            "shelves" => "SELECT COUNT(*) FROM shelves",
            "books" => "SELECT COUNT(*) FROM books",
            "directories" => "SELECT COUNT(*) FROM directories",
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

    // 按书籍列出文档索引记录（按排序值与 ID 升序）
    pub fn list_indexed_documents(&self, book_id: &str) -> Result<Vec<IndexedDocument>, AppError> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, book_id, directory_id, title, sort_order, created_at, updated_at,
                        word_count, char_count, is_hypertext
                 FROM documents
                 WHERE book_id = ?1
                 ORDER BY sort_order ASC, id ASC",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![book_id], |row| {
                let word_count: i64 = row.get(7)?;
                let char_count: i64 = row.get(8)?;
                let is_hypertext: i64 = row.get(9)?;
                Ok(IndexedDocument {
                    id: row.get(0)?,
                    book_id: row.get(1)?,
                    directory_id: row.get(2)?,
                    title: row.get(3)?,
                    sort_order: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                    word_count: word_count.max(0) as u64,
                    char_count: char_count.max(0) as u64,
                    is_hypertext: is_hypertext != 0,
                })
            })
            .map_err(db_err)?;
        let mut documents = Vec::new();
        for row in rows {
            documents.push(row.map_err(db_err)?);
        }
        Ok(documents)
    }

    // 全文检索书籍名称/简介、文档标题/正文、小记标题/正文
    pub fn search(&self, keyword: &str, limit: usize) -> Result<Vec<SearchRecord>, AppError> {
        let pattern = format!("%{}%", escape_like(keyword));
        let mut stmt = self
            .conn
            .prepare(
                "SELECT 'book' AS kind, id, name AS title, description AS body, NULL AS book_id, updated_at
                 FROM books
                 WHERE name LIKE ?1 ESCAPE '\\' OR description LIKE ?1 ESCAPE '\\'
                 UNION ALL
                 SELECT 'directory', id, name, description, book_id, updated_at
                 FROM directories
                 WHERE name LIKE ?1 ESCAPE '\\' OR description LIKE ?1 ESCAPE '\\'
                 UNION ALL
                 SELECT 'document', id, title, content_text, book_id, updated_at
                 FROM documents
                 WHERE title LIKE ?1 ESCAPE '\\' OR content_text LIKE ?1 ESCAPE '\\'
                 UNION ALL
                 SELECT 'note', id, title, content_text, NULL, updated_at
                 FROM notes
                 WHERE title LIKE ?1 ESCAPE '\\' OR content_text LIKE ?1 ESCAPE '\\'
                 ORDER BY updated_at DESC
                 LIMIT ?2",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![pattern, limit as i64], |row| {
                let kind: String = row.get(0)?;
                let id: String = row.get(1)?;
                let title: String = row.get(2)?;
                let body: String = row.get(3)?;
                let book_id: Option<String> = row.get(4)?;
                let updated_at: String = row.get(5)?;
                Ok(SearchRecord {
                    kind,
                    id,
                    title,
                    snippet: make_snippet(&body, keyword),
                    book_id,
                    updated_at,
                })
            })
            .map_err(db_err)?;
        let mut records = Vec::new();
        for row in rows {
            records.push(row.map_err(db_err)?);
        }
        Ok(records)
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

    // 查询书籍内文档引用的全部附件哈希
    pub fn book_asset_hashes(&self, book_id: &str) -> Result<Vec<String>, AppError> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT DISTINCT document_assets.asset_hash
                 FROM document_assets
                 JOIN documents ON documents.id = document_assets.document_id
                 WHERE documents.book_id = ?1
                 ORDER BY document_assets.asset_hash",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![book_id], |row| row.get::<_, String>(0))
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
    tx.execute("DELETE FROM directories", []).map_err(db_err)?;
    tx.execute("DELETE FROM books", []).map_err(db_err)?;
    tx.execute("DELETE FROM shelves", []).map_err(db_err)?;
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

// 在事务中写入书架索引
fn insert_shelf_in_tx(tx: &Transaction<'_>, shelf: &Bookshelf) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO shelves (id, name, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            sort_order = excluded.sort_order,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at",
        params![
            shelf.id,
            shelf.name,
            shelf.sort_order,
            shelf.created_at,
            shelf.updated_at
        ],
    )
    .map_err(db_err)?;
    Ok(())
}

// 在事务中写入书籍索引
fn insert_book_in_tx(tx: &Transaction<'_>, book: &Book) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO books (id, name, shelf_id, sort_order, description, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            shelf_id = excluded.shelf_id,
            sort_order = excluded.sort_order,
            description = excluded.description,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at",
        params![
            book.id,
            book.name,
            book.shelf_id,
            book.sort_order,
            book.description,
            book.created_at,
            book.updated_at
        ],
    )
    .map_err(db_err)?;
    Ok(())
}

// 在事务中写入目录索引
fn insert_directory_in_tx(tx: &Transaction<'_>, directory: &Directory) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO directories (id, book_id, parent_id, name, description, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
            book_id = excluded.book_id,
            parent_id = excluded.parent_id,
            name = excluded.name,
            description = excluded.description,
            sort_order = excluded.sort_order,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at",
        params![
            directory.id,
            directory.book_id,
            directory.parent_id,
            directory.name,
            directory.description,
            directory.sort_order,
            directory.created_at,
            directory.updated_at
        ],
    )
    .map_err(db_err)?;
    Ok(())
}

// 在事务中写入文档索引及附件引用
fn upsert_document_in_tx(tx: &Transaction<'_>, document: &Document) -> Result<(), AppError> {
    // 同步计算字数与超文本标记，供列表与统计直接查询
    let stats = count_content(&document.content);
    let is_hypertext = if is_hypertext_content(&document.content) {
        1i64
    } else {
        0i64
    };
    tx.execute(
        "INSERT INTO documents (id, book_id, directory_id, title, content_text, sort_order, word_count, char_count, is_hypertext, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(id) DO UPDATE SET
            book_id = excluded.book_id,
            directory_id = excluded.directory_id,
            title = excluded.title,
            content_text = excluded.content_text,
            sort_order = excluded.sort_order,
            word_count = excluded.word_count,
            char_count = excluded.char_count,
            is_hypertext = excluded.is_hypertext,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at",
        params![
            document.id,
            document.book_id,
            document.directory_id,
            document.title,
            extract_document_text(document),
            document.sort_order,
            stats.word_count as i64,
            stats.char_count as i64,
            is_hypertext,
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
    // 正文与独立位图布局中的合法哈希均写入附件引用索引
    let mut hashes = BTreeSet::new();
    collect_asset_hashes(&document.content, &mut hashes);
    if let Some(layout) = &document.bitmap_layout {
        collect_asset_hashes(layout, &mut hashes);
    }
    for hash in hashes {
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
        "INSERT INTO notes (id, title, content_text, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            content_text = excluded.content_text,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at",
        params![
            note.id,
            note.title,
            extract_plain_text(&note.content),
            note.created_at,
            note.updated_at
        ],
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

// 从 ProseMirror 正文提取可检索纯文本
fn extract_plain_text(content: &Value) -> String {
    let mut parts = Vec::new();
    collect_plain_text(content, &mut parts);
    parts.join(" ")
}

// 从文档正文与独立位图布局提取可检索文本（附加位图布局中的附件名称）
fn extract_document_text(document: &Document) -> String {
    let mut parts = Vec::new();
    collect_plain_text(&document.content, &mut parts);
    if let Some(layout) = &document.bitmap_layout {
        collect_layout_asset_names(layout, &mut parts);
    }
    parts.join(" ")
}

// 递归收集位图布局中带合法哈希与名称字段的对象名称
fn collect_layout_asset_names(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            let has_valid_hash = map
                .get("hash")
                .and_then(Value::as_str)
                .map(|hash| validate_hash(hash).is_ok())
                .unwrap_or(false);
            if has_valid_hash {
                if let Some(name) = map.get("name").and_then(Value::as_str) {
                    if !name.is_empty() {
                        out.push(name.to_string());
                    }
                }
            }
            for child in map.values() {
                collect_layout_asset_names(child, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_layout_asset_names(item, out);
            }
        }
        _ => {}
    }
}

// 递归收集文本节点与附件名称
fn collect_plain_text(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            // 位图混合块：额外收集文本块文本，并跳过 attrs 递归避免重复
            if map.get("type").and_then(Value::as_str) == Some("bitmapMixedBlock") {
                if let Some(blocks) = map
                    .get("attrs")
                    .and_then(Value::as_object)
                    .and_then(|attrs| attrs.get("text_blocks"))
                    .and_then(Value::as_array)
                {
                    for block in blocks {
                        if let Some(text) = block.get("text").and_then(Value::as_str) {
                            if !text.is_empty() {
                                out.push(text.to_string());
                            }
                        }
                    }
                }
                for (key, child) in map {
                    if key != "attrs" {
                        collect_plain_text(child, out);
                    }
                }
                return;
            }
            // 文本节点 content.text
            if let Some(text) = map.get("text").and_then(Value::as_str) {
                if !text.is_empty() {
                    out.push(text.to_string());
                }
            }
            // 附件节点补充名称参与检索
            if map.get("type").and_then(Value::as_str) == Some("attachment") {
                if let Some(name) = map
                    .get("attrs")
                    .and_then(Value::as_object)
                    .and_then(|attrs| attrs.get("name"))
                    .and_then(Value::as_str)
                {
                    out.push(name.to_string());
                }
            }
            // 图集节点补充各图片名称参与检索
            if map.get("type").and_then(Value::as_str) == Some("gallery") {
                if let Some(images) = map
                    .get("attrs")
                    .and_then(Value::as_object)
                    .and_then(|attrs| attrs.get("images"))
                    .and_then(Value::as_array)
                {
                    for image in images {
                        if let Some(name) = image.get("name").and_then(Value::as_str) {
                            out.push(name.to_string());
                        }
                    }
                }
            }
            for child in map.values() {
                collect_plain_text(child, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_plain_text(item, out);
            }
        }
        _ => {}
    }
}

// 转义 LIKE 通配符
fn escape_like(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '%' => out.push_str("\\%"),
            '_' => out.push_str("\\_"),
            _ => out.push(ch),
        }
    }
    out
}

// 生成检索摘要文本
fn make_snippet(body: &str, keyword: &str) -> String {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    const MAX_SNIPPET_CHARS: usize = 120;
    if chars.len() <= MAX_SNIPPET_CHARS {
        return trimmed.to_string();
    }
    let lower = trimmed.to_lowercase();
    let lower_keyword = keyword.to_lowercase();
    let start = lower
        .find(&lower_keyword)
        .map(|byte_pos| lower[..byte_pos].chars().count().saturating_sub(30))
        .unwrap_or(0);
    let end = (start + MAX_SNIPPET_CHARS).min(chars.len());
    let mut snippet: String = chars[start..end].iter().collect();
    if start > 0 {
        snippet.insert(0, '…');
    }
    if end < chars.len() {
        snippet.push('…');
    }
    snippet
}

// 递归遍历 JSON 查找 attrs.hash
fn collect_asset_hashes(value: &Value, out: &mut BTreeSet<String>) {
    match value {
        Value::Object(map) => {
            // 任意对象中的合法 hash 字段视为附件引用（覆盖附件节点与图集图片列表）
            if let Some(hash) = map.get("hash").and_then(Value::as_str) {
                if validate_hash(hash).is_ok() {
                    out.insert(hash.to_string());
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
