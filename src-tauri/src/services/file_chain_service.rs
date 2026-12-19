use crate::domain::model::{AssetMeta, Directory, Document, FileChain, FileChainItem};
use crate::infra::error::AppError;
use crate::infra::id::validate_id;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

// 纯文本/源码类附件扩展名集合（不属于超文本内容，不收录进文件链）
const PURE_TEXT_EXTENSIONS: &[&str] = &[
    "txt", "md", "markdown", "rst", "log", "csv", "tsv", "json", "xml", "yaml", "yml",
    "toml", "ini", "conf", "cfg", "env", "html", "htm", "css", "js", "mjs", "cjs", "ts",
    "tsx", "jsx", "vue", "svelte", "rs", "c", "h", "cpp", "cc", "cxx", "hpp", "hh", "cs",
    "java", "kt", "kts", "go", "py", "rb", "php", "swift", "m", "mm", "sh", "bash", "zsh",
    "ps1", "bat", "cmd", "sql", "graphql", "gql", "proto", "asm", "s",
];

// 文件链可选文档摘要（仅超文本文档）
#[derive(Debug, Clone, Serialize)]
pub struct FileChainDocumentCandidate {
    pub id: String,
    pub book_id: String,
    pub directory_id: Option<String>,
    pub title: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

impl FileChainDocumentCandidate {
    // 由文档构造文件链候选摘要
    fn from_document(document: &Document) -> Self {
        Self {
            id: document.id.clone(),
            book_id: document.book_id.clone(),
            directory_id: document.directory_id.clone(),
            title: document.title.clone(),
            sort_order: document.sort_order,
            created_at: document.created_at.clone(),
            updated_at: document.updated_at.clone(),
        }
    }
}

// 判断附件是否属于纯文本文件（纯文本/源码等不属于超文本内容）
pub fn is_pure_text_asset(meta: &AssetMeta) -> bool {
    // text/* MIME 一律视为纯文本
    if meta.mime.to_ascii_lowercase().starts_with("text/") {
        return true;
    }
    let ext = meta.ext.to_ascii_lowercase();
    PURE_TEXT_EXTENSIONS.contains(&ext.as_str())
}

// 判断文档内容是否包含超文本结构、格式或媒体（纯段落/纯代码块视为纯文本文件）
pub fn is_hypertext_content(content: &Value) -> bool {
    content
        .get("content")
        .and_then(Value::as_array)
        .map(|blocks| blocks.iter().any(block_is_hypertext))
        .unwrap_or(false)
}

// 判断单个块级节点是否具有超文本特征
fn block_is_hypertext(block: &Value) -> bool {
    let Some(node_type) = block.get("type").and_then(Value::as_str) else {
        return false;
    };
    match node_type {
        "paragraph" => inline_has_hypertext(block.get("content")),
        // 代码块与分隔线本身不属于超文本结构
        "codeBlock" | "horizontalRule" => false,
        "" => false,
        // 标题、列表、引用、附件、加密文本、表格等结构均视为超文本内容
        _ => true,
    }
}

// 判断段落内的行内节点是否包含超文本格式或媒体
fn inline_has_hypertext(nodes: Option<&Value>) -> bool {
    let Some(array) = nodes.and_then(Value::as_array) else {
        return false;
    };
    array.iter().any(|node| {
        let node_type = node.get("type").and_then(Value::as_str).unwrap_or("");
        match node_type {
            // 文本节点带任意格式标记（加粗、斜体、链接、行内代码等）即视为超文本
            "text" => node
                .get("marks")
                .and_then(Value::as_array)
                .map(|marks| !marks.is_empty())
                .unwrap_or(false),
            "hardBreak" => false,
            "" => false,
            // 附件、加密文本等行内原子节点属于超文本内容
            _ => true,
        }
    })
}

// 判断文档是否为超文本内容
pub fn is_hypertext_document(document: &Document) -> bool {
    is_hypertext_content(&document.content)
}

// 获取指定书籍的文件链（自动清理已失效或非超文本内容的链项）
pub fn get_file_chain(session: &mut LibrarySession, book_id: &str) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    // 空链无需清理
    if chain.items.is_empty() {
        return Ok(chain);
    }
    let directories = session.store.list_directories(book_id)?;
    let documents = session.store.list_documents(book_id)?;
    let hypertext_ids: HashSet<String> = order_documents_by_tree(&directories, &documents)
        .into_iter()
        .filter(is_hypertext_document)
        .map(|document| document.id)
        .collect();
    let original_len = chain.items.len();
    // 仅保留超文本文档链项与非纯文本附件链项
    chain.items.retain(|item| match item.kind.as_str() {
        "document" => item
            .document_id
            .as_deref()
            .map(|id| hypertext_ids.contains(id))
            .unwrap_or(false),
        "attachment" => item
            .asset_hash
            .as_deref()
            .map(|hash| match session.store.load_asset_meta(hash) {
                Ok(meta) => !is_pure_text_asset(&meta),
                Err(_) => false,
            })
            .unwrap_or(false),
        _ => false,
    });
    // 清理掉不合法链项时写回
    if chain.items.len() != original_len {
        chain.updated_at = now_iso8601();
        session.store.save_file_chain(&chain)?;
    }
    Ok(chain)
}

// 列出书籍内可加入文件链的超文本文档（按目录/文档树顺序）
pub fn list_hypertext_documents(
    session: &mut LibrarySession,
    book_id: &str,
) -> Result<Vec<FileChainDocumentCandidate>, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let directories = session.store.list_directories(book_id)?;
    let documents = session.store.list_documents(book_id)?;
    Ok(order_documents_by_tree(&directories, &documents)
        .into_iter()
        .filter(is_hypertext_document)
        .map(|document| FileChainDocumentCandidate::from_document(&document))
        .collect())
}

// 追加书内文档链项（可带标题锚点）
pub fn add_document_item(
    session: &mut LibrarySession,
    book_id: &str,
    document_id: &str,
    anchor: Option<String>,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(document_id)?;
    let documents = session.store.list_documents(book_id)?;
    let document = documents
        .iter()
        .find(|item| item.id == document_id)
        .ok_or_else(|| AppError::NotFound(format!("文档不存在或不属于指定书籍：{document_id}")))?;
    // 文件链只收录超文本内容，纯文本文件不允许加入
    if !is_hypertext_document(document) {
        return Err(AppError::Validation(
            "纯文本文件不属于超文本内容，不能加入文件链".to_string(),
        ));
    }
    let item = FileChainItem::from_document(document, anchor)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    chain.items.push(item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 追加附件链项
pub fn add_attachment_item(
    session: &mut LibrarySession,
    book_id: &str,
    asset_hash: &str,
    title: Option<String>,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let meta = session.store.load_asset_meta(asset_hash)?;
    // 纯文本文件附件不允许加入文件链
    if is_pure_text_asset(&meta) {
        return Err(AppError::Validation(
            "纯文本文件不属于超文本内容，不能加入文件链".to_string(),
        ));
    }
    let item = FileChainItem::from_asset(&meta, title)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    chain.items.push(item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 移除文件链链项
pub fn remove_item(
    session: &mut LibrarySession,
    book_id: &str,
    item_id: &str,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(item_id)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    let Some(position) = chain.items.iter().position(|item| item.id == item_id) else {
        return Err(AppError::NotFound(format!("文件链项不存在：{item_id}")));
    };
    chain.items.remove(position);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 调整文件链链项顺序：移动到目标索引位置
pub fn move_item(
    session: &mut LibrarySession,
    book_id: &str,
    item_id: &str,
    index: usize,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(item_id)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    let Some(position) = chain.items.iter().position(|item| item.id == item_id) else {
        return Err(AppError::NotFound(format!("文件链项不存在：{item_id}")));
    };
    let item = chain.items.remove(position);
    let target_index = index.min(chain.items.len());
    chain.items.insert(target_index, item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 自动扫描书籍内全部超文本文档并按目录/文档树顺序建立文件链（纯文本文件不收录）
// mode 为 append（保留现有项并追加缺失文档）或 rebuild（重建文档链项并保留非纯文本附件项）
pub fn scan_book_documents(
    session: &mut LibrarySession,
    book_id: &str,
    mode: Option<&str>,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let mode_value = mode.unwrap_or("append");
    // 校验扫描模式
    if !matches!(mode_value, "append" | "rebuild") {
        return Err(AppError::Validation(format!(
            "未知文件链扫描模式：{mode_value}（仅支持 append 或 rebuild）"
        )));
    }
    let directories = session.store.list_directories(book_id)?;
    let documents = session.store.list_documents(book_id)?;
    // 仅保留超文本文档（过滤纯文本/纯代码块文档）
    let hypertext_documents: Vec<Document> = order_documents_by_tree(&directories, &documents)
        .into_iter()
        .filter(is_hypertext_document)
        .collect();
    let hypertext_ids: HashSet<String> = hypertext_documents
        .iter()
        .map(|document| document.id.clone())
        .collect();
    let mut chain = session.store.load_file_chain(book_id)?;
    let original_len = chain.items.len();
    // 校验现有附件链项是否为非纯文本附件
    let mut attachment_valid: HashMap<String, bool> = HashMap::new();
    for item in chain.items.iter().filter(|item| item.kind == "attachment") {
        if let Some(hash) = item.asset_hash.as_deref() {
            if !attachment_valid.contains_key(hash) {
                let valid = session
                    .store
                    .load_asset_meta(hash)
                    .map(|meta| !is_pure_text_asset(&meta))
                    .unwrap_or(false);
                attachment_valid.insert(hash.to_string(), valid);
            }
        }
    }
    // 清理已失效、纯文本文档与纯文本附件链项
    chain.items.retain(|item| match item.kind.as_str() {
        "document" => item
            .document_id
            .as_deref()
            .map(|id| hypertext_ids.contains(id))
            .unwrap_or(false),
        "attachment" => item
            .asset_hash
            .as_deref()
            .map(|hash| attachment_valid.get(hash).copied().unwrap_or(false))
            .unwrap_or(false),
        _ => false,
    });
    // 重建模式移除全部文档链项，保留附件链项
    if mode_value == "rebuild" {
        chain.items.retain(|item| item.kind != "document");
    }
    // 已收录文档 ID 用于去重
    let existing_ids: HashSet<String> = chain
        .items
        .iter()
        .filter_map(|item| item.document_id.clone())
        .collect();
    let mut added = 0;
    for document in &hypertext_documents {
        // 跳过链项中已存在的文档
        if existing_ids.contains(&document.id) {
            continue;
        }
        chain.items.push(FileChainItem::from_document(document, None)?);
        added += 1;
    }
    // 链项发生变化时写回更新时间与文件
    if added > 0 || chain.items.len() != original_len {
        chain.updated_at = now_iso8601();
        session.store.save_file_chain(&chain)?;
    }
    Ok(chain)
}

// 按目录与文档混合树先序收集文档顺序
fn order_documents_by_tree(directories: &[Directory], documents: &[Document]) -> Vec<Document> {
    let known_dir_ids: HashSet<&str> = directories.iter().map(|dir| dir.id.as_str()).collect();
    let mut visited_dirs: HashSet<String> = HashSet::new();
    let mut ordered = Vec::new();
    collect_container_documents(
        None,
        directories,
        documents,
        &known_dir_ids,
        &mut visited_dirs,
        &mut ordered,
    );
    ordered
}

// 递归收集指定容器下的文档（目录优先递归，同类按 sort_order 与 id 排序）
fn collect_container_documents(
    parent_id: Option<&str>,
    directories: &[Directory],
    documents: &[Document],
    known_dir_ids: &HashSet<&str>,
    visited_dirs: &mut HashSet<String>,
    ordered: &mut Vec<Document>,
) {
    enum TreeEntry<'a> {
        Directory(&'a Directory),
        Document(&'a Document),
    }
    let mut entries: Vec<(i64, String, TreeEntry)> = Vec::new();
    for directory in directories {
        let matches = match parent_id {
            Some(parent) => directory.parent_id.as_deref() == Some(parent),
            None => directory.parent_id.is_none()
                || directory
                    .parent_id
                    .as_deref()
                    .map(|parent| !known_dir_ids.contains(parent))
                    .unwrap_or(false),
        };
        // 跳过不匹配或已访问目录
        if !matches || visited_dirs.contains(&directory.id) {
            continue;
        }
        entries.push((
            directory.sort_order,
            format!("{}:{}", directory.id, "0"),
            TreeEntry::Directory(directory),
        ));
    }
    for document in documents {
        if (document.directory_id.as_deref()) != parent_id {
            continue;
        }
        entries.push((
            document.sort_order,
            format!("{}:{}", document.id, "1"),
            TreeEntry::Document(document),
        ));
    }
    entries.sort_by(|left, right| {
        left.0
            .cmp(&right.0)
            .then_with(|| left.1.cmp(&right.1))
    });
    for (_, _, entry) in entries {
        match entry {
            TreeEntry::Directory(directory) => {
                // 标记目录已访问并递归其子项
                if !visited_dirs.insert(directory.id.clone()) {
                    continue;
                }
                collect_container_documents(
                    Some(&directory.id),
                    directories,
                    documents,
                    known_dir_ids,
                    visited_dirs,
                    ordered,
                );
            }
            TreeEntry::Document(document) => ordered.push(document.clone()),
        }
    }
}

// 从书籍文件链移除已删除或移出文档对应的链项
pub fn remove_document_items(
    session: &mut LibrarySession,
    book_id: &str,
    document_ids: &[String],
) -> Result<(), AppError> {
    // 没有目标文档时无需处理
    if document_ids.is_empty() {
        return Ok(());
    }
    let mut chain = session.store.load_file_chain(book_id)?;
    let original_len = chain.items.len();
    // 仅保留不再引用目标文档的链项
    chain.items.retain(|item| {
        !item
            .document_id
            .as_deref()
            .map(|document_id| document_ids.iter().any(|target| target == document_id))
            .unwrap_or(false)
    });
    // 链项数量发生变化时才写回
    if chain.items.len() != original_len {
        chain.updated_at = now_iso8601();
        session.store.save_file_chain(&chain)?;
    }
    Ok(())
}
