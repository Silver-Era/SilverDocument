use crate::domain::validation::validate_hash;
use crate::infra::error::AppError;
use crate::infra::id::validate_id;
use std::fs;
use std::path::{Path, PathBuf};

// 文档库固定文件名与目录名
pub const LIBRARY_FILE_NAME: &str = "library.json";
pub const INDEX_FILE_NAME: &str = "index.db";
pub const LOCK_FILE_NAME: &str = ".lock";
pub const BOOKS_DIR_NAME: &str = "books";
pub const SHELVES_DIR_NAME: &str = "shelves";
pub const NOTES_DIR_NAME: &str = "notes";
pub const ASSETS_DIR_NAME: &str = "assets";
pub const TRASH_DIR_NAME: &str = "trash";
pub const TRASH_ASSETS_DIR_NAME: &str = "assets";
pub const DOCUMENTS_DIR_NAME: &str = "documents";
pub const DIRECTORIES_DIR_NAME: &str = "directories";
pub const BOOKMARKS_DIR_NAME: &str = "bookmarks";
pub const FILE_CHAIN_FILE_NAME: &str = "file_chain.json";
pub const BOOK_FILE_NAME: &str = "book.json";

// 文档库路径计算器
#[derive(Debug, Clone)]
pub struct LibraryPaths {
    root: PathBuf,
}

impl LibraryPaths {
    // 基于文档库根目录创建路径计算器
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    // 获取文档库根目录
    pub fn root(&self) -> &Path {
        &self.root
    }

    // 获取文档库元数据文件路径
    pub fn library_file(&self) -> PathBuf {
        self.root.join(LIBRARY_FILE_NAME)
    }

    // 获取索引数据库路径
    pub fn index_file(&self) -> PathBuf {
        self.root.join(INDEX_FILE_NAME)
    }

    // 获取实例锁文件路径
    pub fn lock_file(&self) -> PathBuf {
        self.root.join(LOCK_FILE_NAME)
    }

    // 获取书架元数据根目录
    pub fn shelves_dir(&self) -> PathBuf {
        self.root.join(SHELVES_DIR_NAME)
    }

    // 获取单个书架元数据文件
    pub fn shelf_file(&self, shelf_id: &str) -> Result<PathBuf, AppError> {
        validate_id(shelf_id)?;
        Ok(self.shelves_dir().join(format!("{shelf_id}.json")))
    }

    // 获取书籍根目录
    pub fn books_dir(&self) -> PathBuf {
        self.root.join(BOOKS_DIR_NAME)
    }

    // 获取单本书籍目录
    pub fn book_dir(&self, book_id: &str) -> Result<PathBuf, AppError> {
        validate_id(book_id)?;
        Ok(self.books_dir().join(book_id))
    }

    // 获取单本书籍元数据文件
    pub fn book_file(&self, book_id: &str) -> Result<PathBuf, AppError> {
        Ok(self.book_dir(book_id)?.join(BOOK_FILE_NAME))
    }

    // 获取单本书籍的文档目录
    pub fn book_documents_dir(&self, book_id: &str) -> Result<PathBuf, AppError> {
        Ok(self.book_dir(book_id)?.join(DOCUMENTS_DIR_NAME))
    }

    // 获取单个文档文件
    pub fn document_file(&self, book_id: &str, document_id: &str) -> Result<PathBuf, AppError> {
        validate_id(document_id)?;
        Ok(self
            .book_documents_dir(book_id)?
            .join(format!("{document_id}.json")))
    }

    // 获取单本书籍的目录元数据目录
    pub fn book_directories_dir(&self, book_id: &str) -> Result<PathBuf, AppError> {
        Ok(self.book_dir(book_id)?.join(DIRECTORIES_DIR_NAME))
    }

    // 获取单个目录元数据文件
    pub fn directory_file(&self, book_id: &str, directory_id: &str) -> Result<PathBuf, AppError> {
        validate_id(directory_id)?;
        Ok(self
            .book_directories_dir(book_id)?
            .join(format!("{directory_id}.json")))
    }

    // 获取单本书籍的书签目录
    pub fn book_bookmarks_dir(&self, book_id: &str) -> Result<PathBuf, AppError> {
        Ok(self.book_dir(book_id)?.join(BOOKMARKS_DIR_NAME))
    }

    // 获取单个书签定义文件
    pub fn bookmark_file(&self, book_id: &str, bookmark_id: &str) -> Result<PathBuf, AppError> {
        validate_id(bookmark_id)?;
        Ok(self
            .book_bookmarks_dir(book_id)?
            .join(format!("{bookmark_id}.json")))
    }

    // 获取单本书籍的文件链文件
    pub fn file_chain_file(&self, book_id: &str) -> Result<PathBuf, AppError> {
        Ok(self.book_dir(book_id)?.join(FILE_CHAIN_FILE_NAME))
    }

    // 获取小记根目录
    pub fn notes_dir(&self) -> PathBuf {
        self.root.join(NOTES_DIR_NAME)
    }

    // 获取单个小记文件
    pub fn note_file(&self, note_id: &str) -> Result<PathBuf, AppError> {
        validate_id(note_id)?;
        Ok(self.notes_dir().join(format!("{note_id}.json")))
    }

    // 获取附件根目录
    pub fn assets_dir(&self) -> PathBuf {
        self.root.join(ASSETS_DIR_NAME)
    }

    // 获取附件元数据文件（按哈希前两位分桶）
    pub fn asset_meta_file(&self, hash: &str) -> Result<PathBuf, AppError> {
        validate_hash(hash)?;
        Ok(self
            .assets_dir()
            .join(&hash[..2])
            .join(format!("{hash}.json")))
    }

    // 获取附件二进制文件（按哈希前两位分桶）
    pub fn asset_blob_file(&self, hash: &str, ext: &str) -> Result<PathBuf, AppError> {
        validate_hash(hash)?;
        // 规范化扩展名并校验合法性
        let normalized_ext = ext.trim().to_ascii_lowercase();
        let valid_ext = normalized_ext.len() <= 16
            && normalized_ext.chars().all(|ch| ch.is_ascii_alphanumeric());
        if !valid_ext {
            return Err(AppError::Validation(format!(
                "附件扩展名格式非法：{ext}"
            )));
        }
        let file_name = if normalized_ext.is_empty() {
            hash.to_string()
        } else {
            format!("{hash}.{normalized_ext}")
        };
        Ok(self.assets_dir().join(&hash[..2]).join(file_name))
    }

    // 获取隔离区根目录（未引用附件移入此处暂存，可恢复）
    pub fn trash_dir(&self) -> PathBuf {
        self.root.join(TRASH_DIR_NAME)
    }

    // 获取附件隔离区目录（按批次存放被回收的附件）
    pub fn trash_assets_dir(&self) -> PathBuf {
        self.trash_dir().join(TRASH_ASSETS_DIR_NAME)
    }

    // 确保文档库目录骨架存在
    pub fn ensure_layout(&self) -> Result<(), AppError> {
        for dir in [
            self.root().to_path_buf(),
            self.books_dir(),
            self.shelves_dir(),
            self.notes_dir(),
            self.assets_dir(),
            self.trash_assets_dir(),
        ] {
            fs::create_dir_all(&dir).map_err(|err| AppError::io(&dir, err))?;
        }
        Ok(())
    }
}
