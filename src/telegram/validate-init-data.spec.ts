import { describe, expect, it } from "vitest";
import {
  authenticateTelegramInitData,
  constantTimeEqual,
  getSortedParamsString,
  parseInitData,
} from "./validate-init-data";

const encoder = new TextEncoder();
const botToken = "123456:test-token";

async function sign(fields: Record<string, string>): Promise<string> {
  const dataCheckString = Object.entries(fields)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const webAppKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode("WebAppData"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const secret = await crypto.subtle.sign("HMAC", webAppKey, encoder.encode(botToken));
  const signingKey = await crypto.subtle.importKey(
    "raw",
    secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", signingKey, encoder.encode(dataCheckString)));
  const hash = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return new URLSearchParams({ ...fields, hash }).toString();
}

describe("parseInitData", () => {
  it("parses simple key-value pairs", () => {
    const result = parseInitData('user={"id":123,"first_name":"Test"}&hash=abc&timestamp=1234567890');
    expect(result.user).toBe('{"id":123,"first_name":"Test"}');
    expect(result.hash).toBe("abc");
    expect(result.timestamp).toBe("1234567890");
  });

  it("decodes percent-encoded values", () => {
    const result = parseInitData("first_name=John%20Doe&last_name=Smith");
    expect(result.first_name).toBe("John Doe");
    expect(result.last_name).toBe("Smith");
  });
});

describe("getSortedParamsString", () => {
  it("excludes hash and sorts keys alphabetically", () => {
    const result = getSortedParamsString({
      hash: "abc123",
      timestamp: "1234567890",
      user: "abc",
      version: "1",
    });
    expect(result).toBe(["timestamp=1234567890", "user=abc", "version=1"].join("\n"));
  });
});

describe("constantTimeEqual", () => {
  it("compares equal and different values", () => {
    expect(constantTimeEqual("abc123", "abc123")).toBe(true);
    expect(constantTimeEqual("abc123", "def456")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
  });
});

describe("authenticateTelegramInitData", () => {
  const now = 1_700_000_000;
  const user = JSON.stringify({ id: 42, first_name: "Test" });

  it("returns the user id for a valid signature", async () => {
    const initData = await sign({ auth_date: String(now - 30), user });
    await expect(authenticateTelegramInitData(initData, botToken, now)).resolves.toBe("42");
  });

  it("rejects modified fields", async () => {
    const initData = await sign({ auth_date: String(now - 30), user });
    const tampered = initData.replace("Test", "Other");
    await expect(authenticateTelegramInitData(tampered, botToken, now)).rejects.toThrow("Invalid Telegram signature");
  });

  it("rejects expired data", async () => {
    const initData = await sign({ auth_date: String(now - 7_200), user });
    await expect(authenticateTelegramInitData(initData, botToken, now)).rejects.toThrow("expired");
  });

  it("rejects duplicate parameters", async () => {
    const initData = await sign({ auth_date: String(now - 30), user });
    await expect(authenticateTelegramInitData(`${initData}&auth_date=${now}`, botToken, now)).rejects.toThrow(
      "duplicate",
    );
  });
});
