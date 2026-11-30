const MAX_AUTH_AGE_SECONDS = 60 * 60;

const encoder = new TextEncoder();

export function parseInitData(initData: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(initData)) {
    result[key] = value;
  }
  return result;
}

export function getSortedParamsString(params: Record<string, string>): string {
  return Object.entries(params)
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

export function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function hmacSha256(key: Uint8Array, data: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(data)));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Validates Telegram WebApp initData and returns the authenticated user id.
 * The signature follows the WebAppData scheme: the bot token is the message
 * and "WebAppData" is the HMAC key, then data_check_string is signed with the
 * derived secret.
 */
export async function authenticateTelegramInitData(
  initData: string,
  botToken: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const params = new URLSearchParams(initData);
  const keys = new Set<string>();
  for (const [key] of params) {
    if (keys.has(key)) throw new Error("Telegram init data contains duplicate parameters");
    keys.add(key);
  }

  const receivedHash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  const userRaw = params.get("user");
  if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash) || !Number.isInteger(authDate) || !userRaw) {
    throw new Error("Missing or malformed Telegram init data");
  }
  if (authDate > nowSeconds || nowSeconds - authDate > MAX_AUTH_AGE_SECONDS) {
    throw new Error("Telegram init data has expired");
  }

  const dataCheckString = getSortedParamsString(parseInitData(initData));
  const secretKey = await hmacSha256(encoder.encode("WebAppData"), botToken);
  const expectedHash = toHex(await hmacSha256(secretKey, dataCheckString));
  if (!constantTimeEqual(expectedHash, receivedHash.toLowerCase())) {
    throw new Error("Invalid Telegram signature");
  }

  const user = JSON.parse(userRaw) as { id?: unknown };
  if (typeof user.id !== "number" || !Number.isSafeInteger(user.id) || user.id < 1) {
    throw new Error("Telegram user id is invalid");
  }
  return String(user.id);
}
