import { describe, expect, it } from "vitest";
import { normalize_editor_content } from "./content_normalize";

// 构造测试附件节点
function attachment(hash: string) {
  return {
    type: "attachment",
    attrs: { hash, name: `${hash}.png`, mime: "image/png", size: 10, ext: "png", scale: 1 },
  };
}

describe("normalize_editor_content", () => {
  it("wraps consecutive top-level attachments into a single paragraph", () => {
    const input = {
      type: "doc" as const,
      content: [
        { type: "paragraph", content: [{ type: "text", text: "开头" }] },
        attachment("a"),
        attachment("b"),
        { type: "paragraph", content: [{ type: "text", text: "结尾" }] },
      ],
    };
    const output = normalize_editor_content(input);
    expect(output.content).toHaveLength(3);
    expect(output.content?.[1]).toEqual({
      type: "paragraph",
      content: [attachment("a"), attachment("b")],
    });
  });

  it("keeps inline attachments inside paragraphs untouched", () => {
    const input = {
      type: "doc" as const,
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "前" }, attachment("a"), { type: "text", text: "后" }],
        },
      ],
    };
    const output = normalize_editor_content(input);
    expect(output.content?.[0]).toEqual(input.content[0]);
  });

  it("wraps block attachments nested inside blockquotes and list items", () => {
    const input = {
      type: "doc" as const,
      content: [
        {
          type: "blockquote",
          content: [attachment("q")],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [attachment("l")],
            },
          ],
        },
      ],
    };
    const output = normalize_editor_content(input);
    expect((output.content?.[0] as { content: unknown[] }).content).toEqual([
      { type: "paragraph", content: [attachment("q")] },
    ]);
    const list = output.content?.[1] as { content: { content: unknown[] }[] };
    expect(list.content[0].content).toEqual([
      { type: "paragraph", content: [attachment("l")] },
    ]);
  });

  it("does not mutate the original content object", () => {
    const input = { type: "doc" as const, content: [attachment("a")] };
    const output = normalize_editor_content(input);
    expect(input.content).toEqual([attachment("a")]);
    expect(output.content?.[0]).toEqual({ type: "paragraph", content: [attachment("a")] });
  });
});
