// 加密文本载荷（密文与派生参数，均以 base64 保存）
export interface EncryptedPayload {
  version: number;
  ciphertext: string;
  iv: string;
  salt: string;
  iterations: number;
}

// 默认 PBKDF2 迭代次数
export const DEFAULT_PBKDF2_ITERATIONS = 120000;

// 将字节数组转为 base64 字符串
function bytes_to_base64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1)
    binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

// 将 base64 字符串还原为字节数组
function base64_to_bytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// 由密码与盐值派生 AES-GCM 密钥
async function derive_key(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const key_material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as unknown as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    key_material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

// 使用独立密码对文本进行真实加密（AES-GCM）
export async function encrypt_text(
  plain_text: string,
  password: string,
): Promise<EncryptedPayload> {
  if (!password)
    throw new Error("密码不能为空");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive_key(password, salt, DEFAULT_PBKDF2_ITERATIONS);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(plain_text),
  );
  return {
    version: 1,
    ciphertext: bytes_to_base64(new Uint8Array(cipher)),
    iv: bytes_to_base64(iv),
    salt: bytes_to_base64(salt),
    iterations: DEFAULT_PBKDF2_ITERATIONS,
  };
}

// 使用密码解密密文文本
export async function decrypt_text(
  payload: EncryptedPayload,
  password: string,
): Promise<string> {
  try {
    const salt = base64_to_bytes(payload.salt);
    const iv = base64_to_bytes(payload.iv);
    const ciphertext = base64_to_bytes(payload.ciphertext);
    const iterations = payload.iterations > 0 ? payload.iterations : DEFAULT_PBKDF2_ITERATIONS;
    const key = await derive_key(password, salt, iterations);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as unknown as BufferSource },
      key,
      ciphertext as unknown as BufferSource,
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error("密码错误或密文数据已损坏");
  }
}
