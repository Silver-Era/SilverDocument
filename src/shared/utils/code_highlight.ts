import hljs from "highlight.js/lib/common";

// 代码块语法高亮结果
export interface CodeHighlightResult {
  language: string | null;
  language_name: string | null;
  html: string;
}

// 高亮区间（相对代码文本的 UTF-16 偏移）
export interface HighlightSpan {
  from: number;
  to: number;
  classes: string;
}

// 支持的语言选项
export interface LanguageOption {
  id: string;
  label: string;
}

// 检测与高亮缓存上限
const CACHE_LIMIT = 200;
const detect_cache = new Map<string, string | null>();
const highlight_cache = new Map<string, CodeHighlightResult>();
const span_cache = new Map<string, HighlightSpan[]>();

// 写入缓存并在超限时移除最早条目
function cache_set<T>(cache: Map<string, T>, key: string, value: T): T {
  if (cache.has(key))
    cache.delete(key);
  cache.set(key, value);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined)
      cache.delete(oldest);
  }
  return value;
}

// HTML 转义（无语言或高亮失败时回落为纯文本）
export function escape_html(code: string): string {
  return code
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

// 将显式语言名归一化为 highlight.js 规范语言 ID（空串/auto 返回空串）
export function normalize_language_id(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim().toLowerCase();
  if (!trimmed || trimmed === "auto")
    return "";
  const definition = hljs.getLanguage(trimmed);
  if (!definition)
    return "";
  const exact = hljs.listLanguages().find((id) => id === trimmed);
  if (exact)
    return exact;
  // 别名（如 js / py / sh）映射到已加载的规范 ID
  for (const id of hljs.listLanguages()) {
    const aliases = hljs.getLanguage(id)?.aliases ?? [];
    if (aliases.some((alias) => alias.toLowerCase() === trimmed))
      return id;
  }
  return trimmed;
}

// 获取语言展示名称
export function language_display_name(language: string | null | undefined): string {
  const id = normalize_language_id(language);
  if (!id)
    return "";
  return hljs.getLanguage(id)?.name ?? id;
}

// 获取可选择的常用语言列表（按展示名称排序）
export function list_supported_languages(): LanguageOption[] {
  const options: LanguageOption[] = [];
  for (const id of hljs.listLanguages()) {
    options.push({
      id,
      label: hljs.getLanguage(id)?.name ?? id.toUpperCase(),
    });
  }
  options.sort((left, right) => left.label.localeCompare(right.label, "zh-CN") || left.id.localeCompare(right.id));
  return options;
}

// 基于常见语法特征的规则检测（优先于 highlight.js 自动猜测，避免短片段误判）
function detect_language_by_rules(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed)
    return null;
  // JSON：可直接解析且以对象/数组开头
  if (/^[\[{]/.test(trimmed) && /[\]}]$/.test(trimmed)) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
      // 继续后续规则
    }
  }
  // HTML/XML 标签结构
  if (/^<\?xml\b/i.test(trimmed) || /^<!DOCTYPE\s+html/i.test(trimmed) || /<\/[a-z][\w:-]*>/i.test(trimmed))
    return "xml";
  // Rust
  if (/\b(fn\s+\w+\s*\(|let\s+mut\b|println!\s*\(|use\s+std::|impl\s+\w+|pub\s+fn\s+)/.test(code))
    return "rust";
  // Go
  if (/(^|\n)\s*package\s+main\b/.test(code) || /\bfunc\s+\w+\s*\([^)]*\)\s*\{/.test(code) || /:=/.test(code))
    return "go";
  // Python
  if (
    /(^|\n)\s*(async\s+)?def\s+\w+\s*\([^)]*\)\s*:/.test(code) ||
    /(^|\n)\s*class\s+\w+(\([^)]*\))?\s*:/.test(code) ||
    /(^|\n)\s*if\s+__name__\s*==\s*["']__main__["']\s*:/.test(code) ||
    /(^|\n)\s*(from\s+[\w.]+\s+import\s+\w+|import\s+[\w.]+(\s+as\s+\w+)?)\s*$/.test(code) ||
    (/(^|\n)\s*print\s*\(/.test(code) && !/console\.log/.test(code))
  )
    return "python";
  // TypeScript（在 JavaScript 之前识别类型标注）
  if (
    /\binterface\s+\w+/.test(code) ||
    /\btype\s+\w+\s*=/.test(code) ||
    /\bimport\s+type\b/.test(code) ||
    /:\s*(string|number|boolean|void|unknown|any|never|Record<|Array<)/.test(code)
  )
    return "typescript";
  // JavaScript
  if (
    /\b(const|let|var)\s+\w+\s*=/.test(code) ||
    /=>/.test(code) ||
    /\bconsole\.\w+\s*\(/.test(code) ||
    /\bfunction\s+\w*\s*\(/.test(code) ||
    /\brequire\s*\(/.test(code) ||
    /\b(document|window)\.\w+/.test(code)
  )
    return "javascript";
  // C# / Java
  if (/\busing\s+System(\.\w+)*\s*;/.test(code) || /\bConsole\.WriteLine\s*\(/.test(code))
    return "csharp";
  if (/\bpublic\s+static\s+void\s+main\s*\(/.test(code) || /\bSystem\.out\.println\s*\(/.test(code))
    return "java";
  // C / C++
  if (/#include\s*<[\w./]+>/.test(code) || /\bstd::/.test(code) || /\bint\s+main\s*\(/.test(code))
    return "cpp";
  // CSS
  if (/^\s*(?:[.#]?[\w-]+(?:\s+[.#]?[\w-]+)*|@media[^{]*)\s*\{[\s\S]*:[^;]+;/.test(trimmed) &&
    !/\b(function|return|const|let)\b/.test(code))
    return "css";
  // SQL
  if (/^\s*(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE|WITH)\b/i.test(trimmed))
    return "sql";
  // Shell / Bash
  if (/^#!\s*\/(usr\/bin\/env\s+)?(ba)?sh/.test(trimmed) ||
    (/(^|\n)\s*(echo|export|source|fi|done|esac)\b/.test(code) && /(\$\(|\$\w+|\bthen\b|\bdo\b)/.test(code)))
    return "bash";
  // YAML
  if (/^\s*[\w.-]+:\s+\S/m.test(code) && /\n\s+[\w.-]+:/.test(`\n${code}`) && !/[{};]/.test(code))
    return "yaml";
  // Markdown
  if (/^\s*#{1,6}\s+\S/m.test(trimmed) || /(^|\n)\s*[-*]\s+\S/.test(code) || /^```/.test(trimmed))
    return "markdown";
  return null;
}

// 自动检测代码语言（空内容返回 null）
export function detect_language(code: string): string | null {
  if (!code.trim())
    return null;
  if (detect_cache.has(code))
    return detect_cache.get(code) ?? null;
  let detected: string | null = detect_language_by_rules(code);
  if (!detected) {
    try {
      detected = hljs.highlightAuto(code).language || null;
    } catch {
      detected = null;
    }
  }
  return cache_set(detect_cache, code, detected);
}

// 解析代码块最终语言：显式语言优先，否则自动检测
export function resolve_code_language(code: string, language_attr?: string | null): string | null {
  const explicit = normalize_language_id(language_attr);
  if (explicit)
    return explicit;
  return detect_language(code);
}

// 语法高亮代码并返回 HTML 片段
export function highlight_code(code: string, language_attr?: string | null): CodeHighlightResult {
  const explicit = normalize_language_id(language_attr);
  const cache_key = `${explicit}\u0000${code}`;
  if (highlight_cache.has(cache_key))
    return highlight_cache.get(cache_key) as CodeHighlightResult;
  const language = explicit || detect_language(code);
  if (!language) {
    return cache_set(highlight_cache, cache_key, {
      language: null,
      language_name: null,
      html: escape_html(code),
    });
  }
  try {
    const result = hljs.highlight(code, { language, ignoreIllegals: true });
    return cache_set(highlight_cache, cache_key, {
      language,
      language_name: language_display_name(language) || language,
      html: result.value,
    });
  } catch {
    return cache_set(highlight_cache, cache_key, {
      language: null,
      language_name: null,
      html: escape_html(code),
    });
  }
}

// 解析高亮 HTML 为相对偏移区间（浏览器环境使用 DOM 遍历）
export function parse_highlight_spans(html: string, code_length?: number): HighlightSpan[] {
  if (typeof document === "undefined" || !html)
    return [];
  const container = document.createElement("div");
  container.innerHTML = html;
  const spans: HighlightSpan[] = [];
  let offset = 0;
  const limit = code_length ?? Number.POSITIVE_INFINITY;

  // 递归遍历节点并继承祖先高亮类名
  function walk(node: Node, inherited_classes: string) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? "";
      if (!text)
        return;
      if (inherited_classes && offset < limit) {
        const end = Math.min(offset + text.length, limit);
        if (end > offset)
          spans.push({ from: offset, to: end, classes: inherited_classes });
      }
      offset += text.length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE)
      return;
    const element = node as HTMLElement;
    const own_classes = (element.getAttribute("class") || "")
      .split(/\s+/)
      .filter((item) => item.length > 0);
    const merged = [...inherited_classes.split(" ").filter((item) => item.length > 0)];
    for (const item of own_classes) {
      if (!merged.includes(item))
        merged.push(item);
    }
    const class_text = merged.join(" ");
    for (const child of Array.from(element.childNodes))
      walk(child, class_text);
  }

  for (const child of Array.from(container.childNodes))
    walk(child, "");
  return spans;
}

// 获取代码块高亮区间（带缓存，供 ProseMirror 装饰使用）
export function highlight_spans(code: string, language_attr?: string | null): HighlightSpan[] {
  if (!code)
    return [];
  const explicit = normalize_language_id(language_attr);
  const cache_key = `${explicit}\u0000${code}`;
  if (span_cache.has(cache_key))
    return span_cache.get(cache_key) as HighlightSpan[];
  const { html } = highlight_code(code, language_attr);
  const spans = parse_highlight_spans(html, code.length);
  return cache_set(span_cache, cache_key, spans);
}

// 清空高亮与检测缓存（用于测试）
export function clear_highlight_cache(): void {
  detect_cache.clear();
  highlight_cache.clear();
  span_cache.clear();
}
