import { describe, expect, it } from "vitest";
import type { ProseMirrorDoc } from "../ipc/types";
import { extract_headings } from "./headings";

describe("extract_headings", () => {
  it("extracts heading text and level in document order", () => {
    const doc: ProseMirrorDoc = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "正文" }] },
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "第一章" }],
        },
        {
          type: "heading",
          attrs: { level: 2 },
          content: [
            { type: "text", text: "1.1 " },
            { type: "text", text: "小节", marks: [{ type: "bold" }] },
          ],
        },
        { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "   " }] },
      ],
    };
    expect(extract_headings(doc)).toEqual([
      { level: 1, text: "第一章", index: 1 },
      { level: 2, text: "1.1 小节", index: 2 },
    ]);
  });

  it("returns empty list for documents without content", () => {
    expect(extract_headings({ type: "doc" })).toEqual([]);
  });
});
