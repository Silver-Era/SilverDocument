import { beforeEach, describe, expect, it } from "vitest";
import {
  clear_highlight_cache,
  detect_language,
  escape_html,
  highlight_code,
  highlight_spans,
  language_display_name,
  list_supported_languages,
  normalize_language_id,
  resolve_code_language,
} from "./code_highlight";

describe("code_highlight", () => {
  beforeEach(() => {
    clear_highlight_cache();
  });

  it("normalizes explicit language ids and aliases", () => {
    expect(normalize_language_id("JavaScript")).toBe("javascript");
    expect(normalize_language_id("js")).toBe("javascript");
    expect(normalize_language_id("auto")).toBe("");
    expect(normalize_language_id("")).toBe("");
    expect(normalize_language_id("not-a-language")).toBe("");
    expect(language_display_name("python")).toContain("Python");
  });

  it("detects languages for typical code snippets", () => {
    const js = "const total = items.reduce((sum, item) => sum + item.price, 0);\nconsole.log(total);";
    expect(resolve_code_language(js, null)).toBe("javascript");
    expect(detect_language('{"name": "silver", "count": 3}')).toBe("json");
    expect(detect_language("def hello(x):\n    return x + 1")).toBe("python");
    expect(detect_language("fn main() {\n    println!(\"hi\");\n}")).toBe("rust");
    expect(detect_language("body {\n  color: #333;\n  padding: 8px;\n}")).toBe("css");
    expect(detect_language("SELECT id, name FROM books WHERE id = 1;")).toBe("sql");
    expect(detect_language("interface Book {\n  id: string;\n}")).toBe("typescript");
    expect(resolve_code_language(js, "python")).toBe("python");
    expect(detect_language("   ")).toBeNull();
  });

  it("highlights code and escapes plain text", () => {
    const highlighted = highlight_code("const a = 1; // 注释", "js");
    expect(highlighted.language).toBe("javascript");
    expect(highlighted.html).toContain("hljs-");
    expect(highlighted.html).toContain("const");
    expect(escape_html("<script>\"'&</script>")).toBe(
      "&lt;script&gt;&quot;&#x27;&amp;&lt;/script&gt;",
    );
    expect(highlight_code("", null).html).toBe("");
  });

  it("exposes supported language options and non-DOM fallback", () => {
    const options = list_supported_languages();
    expect(options.length).toBeGreaterThan(20);
    expect(options.some((item) => item.id === "javascript")).toBe(true);
    // Node 测试环境无 document 时安全返回空区间
    expect(highlight_spans("const a = 1;", "javascript")).toEqual([]);
  });
});
