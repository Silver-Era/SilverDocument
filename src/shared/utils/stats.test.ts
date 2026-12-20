import { describe, expect, it } from "vitest";
import { count_content, count_text, format_content_stats, format_count } from "./stats";

describe("count_text", () => {
  it("counts CJK characters individually and continuous alphanumeric tokens as words", () => {
    // 与后端 Rust 测试使用同一示例与期望
    const stats = count_text("你好 world 123！\n测试");
    expect(stats.word_count).toBe(6);
    expect(stats.char_count).toBe(13);
  });

  it("ignores whitespace characters and handles empty text", () => {
    expect(count_text("")).toEqual({ word_count: 0, char_count: 0 });
    expect(count_text(" \n\t ")).toEqual({ word_count: 0, char_count: 0 });
    expect(count_text("hello_world")).toEqual({ word_count: 2, char_count: 11 });
  });
});

describe("count_content", () => {
  it("collects only text nodes and ignores attachment or gallery attributes", () => {
    const content = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "标题" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "你好 world" },
            {
              type: "attachment",
              attrs: { name: "不参与计数的附件名称", hash: "a".repeat(64) },
            },
          ],
        },
        {
          type: "gallery",
          attrs: {
            layout: "grid",
            images: [{ hash: "b".repeat(64), name: "图片名称也不计数" }],
          },
        },
      ],
    };
    const stats = count_content(content);
    // 标题(2) + 你好(2) + world(1) = 5 词；字符 2 + 2 + 5 = 9
    expect(stats.word_count).toBe(5);
    expect(stats.char_count).toBe(9);
  });
});

describe("stats formatting", () => {
  it("formats counts with thousands separators and summary text", () => {
    expect(format_count(1234567)).toBe("1,234,567");
    expect(format_count(Number.NaN)).toBe("0");
    expect(format_content_stats({ word_count: 1200, char_count: 3400 })).toBe(
      "1,200 字 · 3,400 字符",
    );
  });
});
