use serde::Serialize;
use serde_json::Value;

// 文档内容字数统计
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
pub struct ContentStats {
    pub word_count: u64,
    pub char_count: u64,
}

// 判断字符是否为 CJK 字符（中日韩文字逐个计词）
fn is_cjk_char(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x3040..=0x30FF
            | 0xAC00..=0xD7AF
    )
}

// 统计一段文本的字数与字符数
// word_count：CJK 字符逐个计数，连续字母数字记为一个词
// char_count：不含空白字符的全部 Unicode 字符数
pub fn count_text(text: &str) -> ContentStats {
    let mut word_count = 0u64;
    let mut char_count = 0u64;
    let mut in_word = false;
    for ch in text.chars() {
        if ch.is_whitespace() {
            in_word = false;
            continue;
        }
        char_count += 1;
        if is_cjk_char(ch) {
            word_count += 1;
            in_word = false;
        } else if ch.is_alphanumeric() {
            if !in_word {
                word_count += 1;
                in_word = true;
            }
        } else {
            in_word = false;
        }
    }
    ContentStats {
        word_count,
        char_count,
    }
}

// 统计 ProseMirror 文档内容字数（遍历文本节点）
pub fn count_content(content: &Value) -> ContentStats {
    let mut text = String::new();
    collect_text_nodes(content, &mut text);
    count_text(&text)
}

// 递归收集文本节点内容
fn collect_text_nodes(value: &Value, out: &mut String) {
    match value {
        Value::Object(map) => {
            // 仅文本节点计入字数，附件名称等属性不计数
            if map.get("type").and_then(Value::as_str) == Some("text") {
                if let Some(text) = map.get("text").and_then(Value::as_str) {
                    out.push_str(text);
                    out.push('\n');
                }
            }
            // 位图混合块需要额外计入其文本块文本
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
                                out.push_str(text);
                                out.push('\n');
                            }
                        }
                    }
                }
            }
            for child in map.values() {
                collect_text_nodes(child, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_text_nodes(item, out);
            }
        }
        _ => {}
    }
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
