import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { validateTelegramInitData } from "./validate-init-data";

const token = "test-token-only";
const now = 1_800_000_000;

function signedInitData(fields: Record<string, string>): string {
  const data = new URLSearchParams(fields);
  const check = [...data.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  data.set("hash", createHmac("sha256", secret).update(check).digest("hex"));
  return data.toString();
}

describe("validateTelegramInitData", () => {
  it("accepts a fresh correctly signed Telegram user and returns its id", () => {
    const initData = signedInitData({ auth_date: String(now), user: JSON.stringify({ id: 42 }) });
    expect(validateTelegramInitData(initData, token, createHmac, undefined, now)).toBe("42");
  });

  it("rejects a tampered user payload", () => {
    const valid = signedInitData({ auth_date: String(now), user: JSON.stringify({ id: 42 }) });
    const tampered = valid.replace("42", "43");
    expect(() => validateTelegramInitData(tampered, token, createHmac, undefined, now)).toThrow();
  });

  it("rejects duplicate parameters instead of accepting ambiguous signed data", () => {
    const initData = signedInitData({ auth_date: String(now), user: JSON.stringify({ id: 42 }) });
    expect(() => validateTelegramInitData(`${initData}&hash=${"0".repeat(64)}`, token, createHmac, undefined, now))
      .toThrow("duplicate parameters");
  });

  it("rejects stale init data", () => {
    const initData = signedInitData({ auth_date: String(now - 3601), user: JSON.stringify({ id: 42 }) });
    expect(() => validateTelegramInitData(initData, token, createHmac, undefined, now)).toThrow("expired");
  });
});
