import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_INIT_DATA_AGE_SECONDS = 60 * 60;

/**
 * Parses Telegram Mini App initData into decoded key-value pairs.
 * Duplicate keys are rejected: Telegram signs a single value per key, so
 * accepting duplicates would make validation ambiguous.
 */
export function parseInitData(initData: string): Record<string, string> {
  const params: Record<string, string> = {};
  const search = new URLSearchParams(initData);
  for (const [key, value] of search.entries()) {
    if (Object.hasOwn(params, key)) {
      throw new Error("initData contains duplicate parameters");
    }
    params[key] = value;
  }
  return params;
}

function buildDataCheckString(params: Record<string, string>): string {
  return Object.keys(params)
    .filter((key) => key !== "hash")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("\n");
}

/**
 * Validates Telegram initData and returns the authenticated Telegram user id.
 *
 * Telegram derives the signing secret from the bot token, not from the token
 * directly: secret = HMAC_SHA256("WebAppData", bot_token). The signature is
 * then HMAC_SHA256(secret, data_check_string).
 *
 * Source: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function validateTelegramInitData(
  initData: string,
  botToken: string,
  hmac: typeof createHmac = createHmac,
  compare: typeof timingSafeEqual = timingSafeEqual,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const params = parseInitData(initData);
  const receivedHash = params.hash;
  if (!receivedHash || !/^[0-9a-f]{64}$/i.test(receivedHash)) {
    throw new Error("initData has no valid hash");
  }

  const secret = hmac("sha256", "WebAppData").update(botToken).digest();
  const expectedHash = hmac("sha256", secret).update(buildDataCheckString(params)).digest("hex");
  const expected = Buffer.from(expectedHash, "hex");
  const received = Buffer.from(receivedHash, "hex");
  if (expected.length !== received.length || !compare(expected, received)) {
    throw new Error("initData signature is invalid");
  }

  const authDate = Number(params.auth_date);
  if (!Number.isInteger(authDate) || authDate < 1) {
    throw new Error("initData auth_date is invalid");
  }
  if (nowSeconds - authDate > MAX_INIT_DATA_AGE_SECONDS) {
    throw new Error("initData is expired");
  }

  if (!params.user) throw new Error("initData has no user");
  let user: unknown;
  try {
    user = JSON.parse(params.user);
  } catch {
    throw new Error("initData user is malformed");
  }
  const id = typeof user === "object" && user !== null
    ? (user as { id?: unknown }).id
    : undefined;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) {
    throw new Error("initData user id is invalid");
  }

  return String(id);
}
