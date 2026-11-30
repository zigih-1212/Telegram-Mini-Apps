import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHmac, timingSafeEqual } from "node:crypto";
import { validateTelegramInitData } from "./validate-init-data";

@Injectable()
export class TelegramAuthGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      telegramUserId?: string;
    }>();
    const initData = request.headers["x-telegram-init-data"];
    if (!initData && this.config.get<string>("DEV_AUTH_ENABLED") === "true" && process.env.NODE_ENV !== "production") {
      request.telegramUserId = "dev-user-1";
      return true;
    }
    const token = this.config.get<string>("TELEGRAM_BOT_TOKEN");
    if (!initData || !token) throw new UnauthorizedException("Telegram authentication is required");
    try {
      const userId = validateTelegramInitData(initData, token, createHmac, timingSafeEqual);
      request.telegramUserId = userId;
      return true;
    } catch {
      throw new UnauthorizedException("Telegram authentication is invalid or expired");
    }
  }
}
