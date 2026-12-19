import { describe, expect, it } from "vitest";
import { decrypt_text, encrypt_text } from "./crypto";

describe("encrypted text crypto", () => {
  it("encrypts and decrypts unicode text with the same password", async () => {
    const plain = "白银纪事 · 机密段落\n第二行";
    const payload = await encrypt_text(plain, "p@ssw0rd");
    expect(payload.ciphertext).not.toContain(plain);
    expect(await decrypt_text(payload, "p@ssw0rd")).toBe(plain);
  });

  it("produces different ciphertext for the same text and password", async () => {
    const first = await encrypt_text("同一段文本", "secret");
    const second = await encrypt_text("同一段文本", "secret");
    expect(first.salt).not.toBe(second.salt);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(await decrypt_text(second, "secret")).toBe("同一段文本");
  });

  it("rejects wrong passwords", async () => {
    const payload = await encrypt_text("机密", "right-password");
    await expect(decrypt_text(payload, "wrong-password")).rejects.toThrow("密码错误");
  });

  it("rejects tampered ciphertext", async () => {
    const payload = await encrypt_text("机密", "secret");
    const tampered = {
      ...payload,
      ciphertext: payload.ciphertext.slice(0, -4) + "AAAA",
    };
    await expect(decrypt_text(tampered, "secret")).rejects.toThrow("密码错误");
  });
});
