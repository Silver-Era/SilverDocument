import { describe, expect, it } from "vitest";
import { parse_app_error } from "./error";

describe("parse_app_error", () => {
  it("结构化后端错误对象原样保留 code 与 message", () => {
    expect(parse_app_error({ code: "validation", message: "名称为空" })).toEqual({
      code: "validation",
      message: "名称为空",
    });
  });

  it("原生 Error 转为 unknown 错误码并保留消息", () => {
    expect(parse_app_error(new Error("网络异常"))).toEqual({
      code: "unknown",
      message: "网络异常",
    });
  });

  it("字符串错误转为 unknown 错误码", () => {
    expect(parse_app_error("磁盘写入失败")).toEqual({
      code: "unknown",
      message: "磁盘写入失败",
    });
  });

  it("无法识别的值返回统一中文兜底消息", () => {
    expect(parse_app_error({ unexpected: true })).toEqual({
      code: "unknown",
      message: "未知错误",
    });
    expect(parse_app_error(null)).toEqual({ code: "unknown", message: "未知错误" });
  });
});
