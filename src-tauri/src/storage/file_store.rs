use crate::domain::model::{
    AssetMeta, Book, Bookmark, Bookshelf, Directory, Document, FileChain, Library, Note,
};
use crate::domain::validation::{
    ensure_supported_version, validate_bitmap_layout, validate_document_content,
};
use crate::infra::error::AppError;
use crate::infra::id::validate_id;
use crate::storage::atomic::{read_json, remove_dir_all_retry, write_json_atomic};
use crate::storage::paths::LibraryPaths;
use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

// 基于文件目录的文档库存储
#[derive(Debug, Clone)]
pub struct FileStore {
    paths: LibraryPaths,
}

impl FileStore {
    // 创建文档库文件存储
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            paths: LibraryPaths::new(root),
        }
    }

    // 获取路径计算器
    pub fn paths(&self) -> &LibraryPaths {
        &self.paths
    }

    // 判断文档库元数据是否存在
    pub fn library_exists(&self) -> bool {
        self.paths.library_file().exists()
    }

    // 创建新文档库
    pub fn create_library(&self, name: &str) -> Result<Library, AppError> {
        // 已有文档库时拒绝覆盖
        if self.library_exists() {
            return Err(AppError::Conflict(format!(
                "文档库已存在：{}",
                self.paths.root().display()
            )));
        }
        let library = Library::new(name)?;
        self.paths.ensure_layout()?;
        write_json_atomic(&self.paths.library_file(), &library)?;
        Ok(library)
    }

    // 读取文档库元数据
    pub fn open_library(&self) -> Result<Library, AppError> {
        let library: Library = read_json(&self.paths.library_file())?;
        ensure_supported_version(library.schema_version, "文档库")?;
        validate_id(&library.id)?;
        Ok(library)
    }

    // 保存文档库元数据
    pub fn save_library(&self, library: &Library) -> Result<(), AppError> {
        ensure_supported_version(library.schema_version, "文档库")?;
        validate_id(&library.id)?;
        write_json_atomic(&self.paths.library_file(), library)
    }

    // 保存书架元数据
    pub fn save_shelf(&self, shelf: &Bookshelf) -> Result<(), AppError> {
        ensure_supported_version(shelf.schema_version, "书架")?;
        validate_id(&shelf.id)?;
        let path = self.paths.shelf_file(&shelf.id)?;
        write_json_atomic(&path, shelf)
    }

    // 读取书架元数据
    pub fn load_shelf(&self, shelf_id: &str) -> Result<Bookshelf, AppError> {
        validate_id(shelf_id)?;
        let path = self.paths.shelf_file(shelf_id)?;
        let shelf: Bookshelf = read_json(&path)?;
        ensure_supported_version(shelf.schema_version, "书架")?;
        Ok(shelf)
    }

    // 列出全部书架元数据
    pub fn list_shelves(&self) -> Result<Vec<Bookshelf>, AppError> {
        let shelves_dir = self.paths.shelves_dir();
        let mut shelves = Vec::new();
        // 书架目录不存在视为空列表
        let entries = match fs::read_dir(&shelves_dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(shelves),
            Err(err) => return Err(AppError::io(&shelves_dir, err)),
        };
        for entry in entries {
            let entry = entry.map_err(|err| AppError::io(&shelves_dir, err))?;
            let path = entry.path();
            // 仅处理 .json 书架文件
            if !path.is_file() || path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let shelf: Bookshelf = read_json(&path)?;
            ensure_supported_version(shelf.schema_version, "书架")?;
            shelves.push(shelf);
        }
        shelves.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then(a.id.cmp(&b.id)));
        Ok(shelves)
    }

    // 删除书架元数据文件
    pub fn delete_shelf(&self, shelf_id: &str) -> Result<(), AppError> {
        validate_id(shelf_id)?;
        let path = self.paths.shelf_file(shelf_id)?;
        remove_file_or_not_found(&path, &format!("书架不存在：{shelf_id}"))
    }

    // 保存书籍元数据
    pub fn save_book(&self, book: &Book) -> Result<(), AppError> {
        ensure_supported_version(book.schema_version, "书籍")?;
        validate_id(&book.id)?;
        // 校验所属书架 ID 格式
        if let Some(shelf_id) = &book.shelf_id {
            validate_id(shelf_id)?;
        }
        let path = self.paths.book_file(&book.id)?;
        write_json_atomic(&path, book)
    }

    // 读取书籍元数据
    pub fn load_book(&self, book_id: &str) -> Result<Book, AppError> {
        validate_id(book_id)?;
        let path = self.paths.book_file(book_id)?;
        let book: Book = read_json(&path)?;
        ensure_supported_version(book.schema_version, "书籍")?;
        Ok(book)
    }

    // 列出全部书籍元数据
    pub fn list_books(&self) -> Result<Vec<Book>, AppError> {
        let books_dir = self.paths.books_dir();
        let mut books = Vec::new();
        // 书籍目录不存在视为空列表
        let entries = match fs::read_dir(&books_dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(books),
            Err(err) => return Err(AppError::io(&books_dir, err)),
        };
        for entry in entries {
            let entry = entry.map_err(|err| AppError::io(&books_dir, err))?;
            // 仅处理目录项
            if !entry
                .file_type()
                .map_err(|err| AppError::io(entry.path(), err))?
                .is_dir()
            {
                continue;
            }
            let book_file = entry.path().join(crate::storage::paths::BOOK_FILE_NAME);
            // 跳过缺少元数据的残留目录
            if !book_file.exists() {
                continue;
            }
            let book: Book = read_json(&book_file)?;
            ensure_supported_version(book.schema_version, "书籍")?;
            books.push(book);
        }
        books.sort_by(|a, b| {
            book_group_key(a)
                .cmp(&book_group_key(b))
                .then(a.sort_order.cmp(&b.sort_order))
                .then(a.id.cmp(&b.id))
        });
        Ok(books)
    }

    // 删除书籍及其全部目录与文档文件
    pub fn delete_book(&self, book_id: &str) -> Result<(), AppError> {
        let dir = self.paths.book_dir(book_id)?;
        // 目录不存在视为书籍不存在
        if !dir.exists() {
            return Err(AppError::NotFound(format!("书籍不存在：{book_id}")));
        }
        remove_dir_all_retry(&dir).map_err(|err| AppError::io(&dir, err))
    }

    // 保存目录元数据
    pub fn save_directory(&self, directory: &Directory) -> Result<(), AppError> {
        ensure_supported_version(directory.schema_version, "目录")?;
        validate_id(&directory.id)?;
        validate_id(&directory.book_id)?;
        // 校验父目录 ID 格式
        if let Some(parent_id) = &directory.parent_id {
            validate_id(parent_id)?;
        }
        let path = self
            .paths
            .directory_file(&directory.book_id, &directory.id)?;
        write_json_atomic(&path, directory)
    }

    // 读取目录元数据
    pub fn load_directory(&self, book_id: &str, directory_id: &str) -> Result<Directory, AppError> {
        validate_id(book_id)?;
        validate_id(directory_id)?;
        let path = self.paths.directory_file(book_id, directory_id)?;
        let directory: Directory = read_json(&path)?;
        ensure_supported_version(directory.schema_version, "目录")?;
        Ok(directory)
    }

    // 列出书籍内全部目录
    pub fn list_directories(&self, book_id: &str) -> Result<Vec<Directory>, AppError> {
        validate_id(book_id)?;
        let directories_dir = self.paths.book_directories_dir(book_id)?;
        let mut directories = Vec::new();
        // 目录不存在视为空列表
        let entries = match fs::read_dir(&directories_dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(directories),
            Err(err) => return Err(AppError::io(&directories_dir, err)),
        };
        for entry in entries {
            let entry = entry.map_err(|err| AppError::io(&directories_dir, err))?;
            let path = entry.path();
            // 仅处理 .json 目录文件
            if !path.is_file() || path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let directory: Directory = read_json(&path)?;
            ensure_supported_version(directory.schema_version, "目录")?;
            directories.push(directory);
        }
        directories.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then(a.id.cmp(&b.id)));
        Ok(directories)
    }

    // 删除目录元数据文件
    pub fn delete_directory(&self, book_id: &str, directory_id: &str) -> Result<(), AppError> {
        validate_id(book_id)?;
        validate_id(directory_id)?;
        let path = self.paths.directory_file(book_id, directory_id)?;
        remove_file_or_not_found(&path, &format!("目录不存在：{directory_id}"))
    }

    // 保存文档
    pub fn save_document(&self, document: &Document) -> Result<(), AppError> {
        ensure_supported_version(document.schema_version, "文档")?;
        validate_id(&document.id)?;
        validate_id(&document.book_id)?;
        // 校验所属目录 ID 格式
        if let Some(directory_id) = &document.directory_id {
            validate_id(directory_id)?;
        }
        validate_document_content(&document.content)?;
        // 位图布局字段存在时同样进行基础校验
        if let Some(layout) = &document.bitmap_layout {
            validate_bitmap_layout(layout)?;
        }
        let path = self.paths.document_file(&document.book_id, &document.id)?;
        write_json_atomic(&path, document)
    }

    // 读取文档
    pub fn load_document(&self, book_id: &str, document_id: &str) -> Result<Document, AppError> {
        validate_id(book_id)?;
        validate_id(document_id)?;
        let path = self.paths.document_file(book_id, document_id)?;
        let document: Document = read_json(&path)?;
        ensure_supported_version(document.schema_version, "文档")?;
        validate_document_content(&document.content)?;
        // 位图布局字段存在时同样进行基础校验
        if let Some(layout) = &document.bitmap_layout {
            validate_bitmap_layout(layout)?;
        }
        Ok(document)
    }

    // 列出书籍内全部文档
    pub fn list_documents(&self, book_id: &str) -> Result<Vec<Document>, AppError> {
        validate_id(book_id)?;
        let documents_dir = self.paths.book_documents_dir(book_id)?;
        let mut documents = Vec::new();
        // 文档目录不存在视为空列表
        let entries = match fs::read_dir(&documents_dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(documents),
            Err(err) => return Err(AppError::io(&documents_dir, err)),
        };
        for entry in entries {
            let entry = entry.map_err(|err| AppError::io(&documents_dir, err))?;
            let path = entry.path();
            // 仅处理 .json 文档文件
            if !path.is_file() || path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let document: Document = read_json(&path)?;
            ensure_supported_version(document.schema_version, "文档")?;
            documents.push(document);
        }
        documents.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then(a.id.cmp(&b.id)));
        Ok(documents)
    }

    // 删除文档
    pub fn delete_document(&self, book_id: &str, document_id: &str) -> Result<(), AppError> {
        validate_id(book_id)?;
        validate_id(document_id)?;
        let path = self.paths.document_file(book_id, document_id)?;
        remove_file_or_not_found(&path, &format!("文档不存在：{document_id}"))
    }

    // 保存书签定义
    pub fn save_bookmark(&self, bookmark: &Bookmark) -> Result<(), AppError> {
        ensure_supported_version(bookmark.schema_version, "书签")?;
        validate_id(&bookmark.id)?;
        validate_id(&bookmark.book_id)?;
        let path = self.paths.bookmark_file(&bookmark.book_id, &bookmark.id)?;
        write_json_atomic(&path, bookmark)
    }

    // 读取书籍内的单个书签定义
    pub fn load_bookmark(&self, book_id: &str, bookmark_id: &str) -> Result<Bookmark, AppError> {
        validate_id(book_id)?;
        validate_id(bookmark_id)?;
        let path = self.paths.bookmark_file(book_id, bookmark_id)?;
        let bookmark: Bookmark = read_json(&path)?;
        ensure_supported_version(bookmark.schema_version, "书签")?;
        Ok(bookmark)
    }

    // 列出书籍内全部书签定义
    pub fn list_bookmarks(&self, book_id: &str) -> Result<Vec<Bookmark>, AppError> {
        validate_id(book_id)?;
        let bookmarks_dir = self.paths.book_bookmarks_dir(book_id)?;
        let mut bookmarks = Vec::new();
        // 书签目录不存在视为空列表
        let entries = match fs::read_dir(&bookmarks_dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(bookmarks),
            Err(err) => return Err(AppError::io(&bookmarks_dir, err)),
        };
        for entry in entries {
            let entry = entry.map_err(|err| AppError::io(&bookmarks_dir, err))?;
            let path = entry.path();
            // 仅处理 .json 书签文件
            if !path.is_file() || path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let bookmark: Bookmark = read_json(&path)?;
            ensure_supported_version(bookmark.schema_version, "书签")?;
            bookmarks.push(bookmark);
        }
        bookmarks.sort_by(|a, b| a.created_at.cmp(&b.created_at).then(a.id.cmp(&b.id)));
        Ok(bookmarks)
    }

    // 删除书签定义文件
    pub fn delete_bookmark(&self, book_id: &str, bookmark_id: &str) -> Result<(), AppError> {
        validate_id(book_id)?;
        validate_id(bookmark_id)?;
        let path = self.paths.bookmark_file(book_id, bookmark_id)?;
        remove_file_or_not_found(&path, &format!("书签不存在：{bookmark_id}"))
    }

    // 保存书籍文件链
    pub fn save_file_chain(&self, chain: &FileChain) -> Result<(), AppError> {
        ensure_supported_version(chain.schema_version, "文件链")?;
        validate_id(&chain.book_id)?;
        let path = self.paths.file_chain_file(&chain.book_id)?;
        write_json_atomic(&path, chain)
    }

    // 读取书籍文件链（文件尚未创建时返回空链）
    pub fn load_file_chain(&self, book_id: &str) -> Result<FileChain, AppError> {
        validate_id(book_id)?;
        let path = self.paths.file_chain_file(book_id)?;
        // 首次访问尚未建立文件链时返回空链
        if !path.exists() {
            return FileChain::empty(book_id);
        }
        let chain: FileChain = read_json(&path)?;
        ensure_supported_version(chain.schema_version, "文件链")?;
        Ok(chain)
    }

    // 保存小记
    pub fn save_note(&self, note: &Note) -> Result<(), AppError> {
        ensure_supported_version(note.schema_version, "小记")?;
        validate_id(&note.id)?;
        validate_document_content(&note.content)?;
        let path = self.paths.note_file(&note.id)?;
        write_json_atomic(&path, note)
    }

    // 读取小记
    pub fn load_note(&self, note_id: &str) -> Result<Note, AppError> {
        validate_id(note_id)?;
        let path = self.paths.note_file(note_id)?;
        let note: Note = read_json(&path)?;
        ensure_supported_version(note.schema_version, "小记")?;
        validate_document_content(&note.content)?;
        Ok(note)
    }

    // 列出全部小记
    pub fn list_notes(&self) -> Result<Vec<Note>, AppError> {
        let notes_dir = self.paths.notes_dir();
        let mut notes = Vec::new();
        // 小记目录不存在视为空列表
        let entries = match fs::read_dir(&notes_dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(notes),
            Err(err) => return Err(AppError::io(&notes_dir, err)),
        };
        for entry in entries {
            let entry = entry.map_err(|err| AppError::io(&notes_dir, err))?;
            let path = entry.path();
            // 仅处理 .json 小记文件
            if !path.is_file() || path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let note: Note = read_json(&path)?;
            ensure_supported_version(note.schema_version, "小记")?;
            notes.push(note);
        }
        notes.sort_by(|a, b| a.id.cmp(&b.id));
        Ok(notes)
    }

    // 删除小记
    pub fn delete_note(&self, note_id: &str) -> Result<(), AppError> {
        validate_id(note_id)?;
        let path = self.paths.note_file(note_id)?;
        remove_file_or_not_found(&path, &format!("小记不存在：{note_id}"))
    }

    // 保存附件元数据
    pub fn save_asset_meta(&self, meta: &AssetMeta) -> Result<(), AppError> {
        ensure_supported_version(meta.schema_version, "附件")?;
        let path = self.paths.asset_meta_file(&meta.hash)?;
        write_json_atomic(&path, meta)
    }

    // 读取附件元数据
    pub fn load_asset_meta(&self, hash: &str) -> Result<AssetMeta, AppError> {
        let path = self.paths.asset_meta_file(hash)?;
        let meta: AssetMeta = read_json(&path)?;
        ensure_supported_version(meta.schema_version, "附件")?;
        Ok(meta)
    }

    // 列出全部附件元数据
    pub fn list_asset_meta(&self) -> Result<Vec<AssetMeta>, AppError> {
        let assets_dir = self.paths.assets_dir();
        let mut assets = Vec::new();
        // 附件目录不存在视为空列表
        let buckets = match fs::read_dir(&assets_dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(assets),
            Err(err) => return Err(AppError::io(&assets_dir, err)),
        };
        for bucket in buckets {
            let bucket = bucket.map_err(|err| AppError::io(&assets_dir, err))?;
            // 仅处理哈希前缀目录
            if !bucket
                .file_type()
                .map_err(|err| AppError::io(bucket.path(), err))?
                .is_dir()
            {
                continue;
            }
            let bucket_dir = bucket.path();
            let entries = fs::read_dir(&bucket_dir).map_err(|err| AppError::io(&bucket_dir, err))?;
            for entry in entries {
                let entry = entry.map_err(|err| AppError::io(&bucket_dir, err))?;
                let path = entry.path();
                // 仅处理附件元数据 .json 文件
                if !path.is_file()
                    || path.extension().and_then(|ext| ext.to_str()) != Some("json")
                {
                    continue;
                }
                let meta: AssetMeta = read_json(&path)?;
                ensure_supported_version(meta.schema_version, "附件")?;
                assets.push(meta);
            }
        }
        assets.sort_by(|a, b| a.hash.cmp(&b.hash));
        Ok(assets)
    }
}

// 计算书籍分组排序键（未上架为空串，其余为书架 ID）
fn book_group_key(book: &Book) -> &str {
    book.shelf_id.as_deref().unwrap_or("")
}

// 删除文件并将缺失转换为未找到错误
fn remove_file_or_not_found(path: &std::path::Path, message: &str) -> Result<(), AppError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::NotFound => Err(AppError::NotFound(message.to_string())),
        Err(err) => Err(AppError::io(path, err)),
    }
}
