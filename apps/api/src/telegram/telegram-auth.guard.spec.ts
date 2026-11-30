import { UnauthorizedException } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TelegramAuthGuard } from "./telegram-auth.guard";
import * as initDataValidation from "./validate-init-data";

function createContext(headers: Record<string, string | undefined>) {
  const request: { headers: Record<string, string | undefined>; telegramUserId?: string } = { headers };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  };
  return { context: context as never, request };
}

describe("TelegramAuthGuard", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps identity in the request context instead of writing a client-visible header", () => {
    const headers = Object.freeze({ "x-telegram-init-data": "signed-init-data" }) as Record<string, string | undefined>;
    const { context, request } = createContext(headers);
    const config = { get: (key: string) => key === "TELEGRAM_BOT_TOKEN" ? "bot-token" : undefined };
    const guard = new TelegramAuthGuard(config as never);
    const validate = vi.spyOn(initDataValidation, "validateTelegramInitData");
    validate.mockReturnValue("42");

    expect(guard.canActivate(context)).toBe(true);
    expect(request.telegramUserId).toBe("42");
    expect(headers["x-telegram-init-data"]).toBe("signed-init-data");
    expect("x-telegram-user-id" in headers).toBe(false);
  });

  it("does not allow the development identity override in production", () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const { context } = createContext({});
      const guard = new TelegramAuthGuard({ get: (key: string) => key === "DEV_AUTH_ENABLED" ? "true" : undefined } as never);
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });
});
