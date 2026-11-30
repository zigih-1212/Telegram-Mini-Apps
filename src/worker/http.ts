import type { Env } from "../types/env";
import { authenticateTelegramInitData } from "../telegram/validate-init-data";

const MAX_BODY_BYTES = 8 * 1024;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function allowedOrigin(request: Request, env: Env): string {
  const origin = request.headers.get("origin");
  return origin && origin === env.WEB_ORIGIN ? origin : env.WEB_ORIGIN;
}

export function corsHeaders(request: Request, env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": allowedOrigin(request, env),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Telegram-Init-Data, X-Idempotency-Key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function jsonResponse(
  request: Request,
  env: Env,
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env),
    },
  });
}

export function errorResponse(
  request: Request,
  env: Env,
  message: string,
  status: number,
): Response {
  return jsonResponse(request, env, { message, statusCode: status }, status);
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_BODY_BYTES) throw new HttpError(413, "Request body is too large");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "Request body is too large");
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
}

export async function authenticateRequest(request: Request, env: Env): Promise<string | null> {
  const initData = request.headers.get("x-telegram-init-data");
  if (!initData && env.DEV_AUTH_ENABLED === "true") return "dev-user-1";
  if (!initData || !env.TELEGRAM_BOT_TOKEN) return null;
  try {
    return await authenticateTelegramInitData(initData, env.TELEGRAM_BOT_TOKEN);
  } catch {
    return null;
  }
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
