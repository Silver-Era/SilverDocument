import { describe, expect, it } from "vitest";
import type { ShortcutWord } from "../ipc/types";
import {
  find_shortcut_match,
  is_tool_shortcut_word,
  shortcut_inserted_length,
  split_shortcut_lines,
} from "./shortcut_words";

const word = (
  trigger: string,
  content: string,
  kind = "text",
  tool_action = "",
): ShortcutWord => ({
  schema_version: 1,
  id: `id-${trigger}`,
  trigger,
  content,
  description: "",
  kind,
  tool_action,
  created_at: "2026-12-20T00:00:00Z",
  updated_at: "2026-12-20T00:00:00Z",
});

describe("find_shortcut_match", () => {
  const words = [word(";sig", "此致敬礼"), word(";s", "简写"), word("待办", "待办：")];

  it("matches trigger at the end of the text before cursor", () => {
    expect(find_shortcut_match("正文;sig", words)?.trigger).toBe(";sig");
    expect(find_shortcut_match("待办", words)?.trigger).toBe("待办");
    expect(find_shortcut_match(";s", words)?.trigger).toBe(";s");
  });

  it("prefers the longest matching trigger", () => {
    const overlapping = [word(";s", "短"), word(";sig", "长")];
    expect(find_shortcut_match(";sig", overlapping)?.trigger).toBe(";sig");
  });

  it("returns null when nothing matches or text is empty", () => {
    expect(find_shortcut_match("", words)).toBeNull();
    expect(find_shortcut_match("普通正文", words)).toBeNull();
    expect(find_shortcut_match(";sig额外", words)).toBeNull();
  });
});

describe("split_shortcut_lines", () => {
  it("splits multiline content and normalizes CRLF", () => {
    expect(split_shortcut_lines("第一行\r\n第二行\n")).toEqual(["第一行", "第二行"]);
    expect(split_shortcut_lines("单行")).toEqual(["单行"]);
  });

  it("computes inserted length with hard breaks", () => {
    expect(shortcut_inserted_length(["第一行", "第二行"])).toBe(7);
    expect(shortcut_inserted_length(["abc"])).toBe(3);
  });
});

describe("is_tool_shortcut_word", () => {
  it("recognizes tool shortcut words and rejects text or missing action", () => {
    expect(is_tool_shortcut_word(word(";h1", "", "tool", "heading1"))).toBe(true);
    expect(is_tool_shortcut_word(word(";sig", "署名", "text"))).toBe(false);
    expect(is_tool_shortcut_word(word(";bad", "", "tool", ""))).toBe(false);
  });
});
