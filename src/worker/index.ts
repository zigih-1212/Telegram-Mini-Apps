import type { Env, OrderQueueMessage } from "../types/env";
import {
  authenticateRequest,
  corsHeaders,
  errorResponse,
  HttpError,
  jsonResponse,
} from "./http";
import { createOrder, getOrder, listOrders, processOrder, relayOutbox } from "./orders";
import { handleTelegramWebhook } from "./telegram";

function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

async function handleRequest(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  const url = new URL(request.url);
  const path = normalizePath(url.pathname);

  if (path === "/api/health" && request.method === "GET") {
    try {
      await env.DB.prepare("SELECT 1 AS ok").first();
      return jsonResponse(request, env, { ok: true, database: "ready" });
    } catch {
      return jsonResponse(request, env, { ok: false, database: "unavailable" }, 503);
    }
  }

  if (path === "/api/telegram/webhook" && request.method === "POST") {
    return jsonResponse(request, env, await handleTelegramWebhook(request, env));
  }

  if (path === "/api/orders" && request.method === "GET") {
    const userId = await authenticateRequest(request, env);
    if (!userId) throw new HttpError(401, "Telegram authentication is required");
    return jsonResponse(request, env, await listOrders(env, userId));
  }

  if (path === "/api/orders" && request.method === "POST") {
    const userId = await authenticateRequest(request, env);
    if (!userId) throw new HttpError(401, "Telegram authentication is required");
    return jsonResponse(request, env, await createOrder(request, env, userId), 201);
  }

  const orderMatch = /^\/api\/orders\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(path);
  const orderId = orderMatch?.[1];
  if (orderId && request.method === "GET") {
    const userId = await authenticateRequest(request, env);
    if (!userId) throw new HttpError(401, "Telegram authentication is required");
    return jsonResponse(request, env, await getOrder(env, userId, orderId));
  }

  throw new HttpError(404, "Route not found");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      if (error instanceof HttpError) {
        return errorResponse(request, env, error.message, error.status);
      }
      console.error(
        "Unhandled worker error:",
        error instanceof Error ? error.message : "unknown error",
      );
      return errorResponse(request, env, "Internal server error", 500);
    }
  },

  async queue(batch: MessageBatch<OrderQueueMessage>, env: Env): Promise<void> {
    for (const message of batch.messages) {
      if (!message.body || typeof message.body.orderId !== "string") {
        message.ack();
        continue;
      }
      try {
        const result = await processOrder(env, message.body.orderId);
        if (result === "retry") {
          message.retry({ delaySeconds: 30 });
        } else {
          message.ack();
        }
      } catch {
        message.retry({ delaySeconds: 30 });
      }
    }
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await relayOutbox(env);
  },
};
