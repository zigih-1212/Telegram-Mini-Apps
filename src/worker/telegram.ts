import type { Env } from "../types/env";
import { constantTimeEqual } from "../telegram/validate-init-data";
import { asRecord, HttpError, readJsonBody } from "./http";
import { confirmPayment, hasPendingOrder, LEARNING_PLAN_PRICE_STARS } from "./orders";

interface PreCheckoutQuery {
  id: string;
  userId: number;
  currency?: string;
  totalAmount?: number;
  invoicePayload?: string;
}

interface StarsPayment {
  userId: string;
  currency?: string;
  totalAmount?: number;
  invoicePayload?: string;
  chargeId?: string;
}

function parsePreCheckout(value: unknown): PreCheckoutQuery | undefined {
  const query = asRecord(value);
  const from = asRecord(query?.from);
  if (typeof query?.id !== "string" || typeof from?.id !== "number" || !Number.isSafeInteger(from.id) || from.id < 1) {
    return undefined;
  }
  return {
    id: query.id,
    userId: from.id,
    currency: typeof query.currency === "string" ? query.currency : undefined,
    totalAmount: typeof query.total_amount === "number" ? query.total_amount : undefined,
    invoicePayload: typeof query.invoice_payload === "string" ? query.invoice_payload : undefined,
  };
}

function parseSuccessfulPayment(value: unknown): StarsPayment | undefined {
  const update = asRecord(value);
  const message = asRecord(update?.message);
  const from = asRecord(message?.from);
  const payment = asRecord(message?.successful_payment);
  if (!payment) return undefined;
  return {
    userId: typeof from?.id === "number" ? String(from.id) : "",
    currency: typeof payment.currency === "string" ? payment.currency : undefined,
    totalAmount: typeof payment.total_amount === "number" ? payment.total_amount : undefined,
    invoicePayload: typeof payment.invoice_payload === "string" ? payment.invoice_payload : undefined,
    chargeId:
      typeof payment.telegram_payment_charge_id === "string"
        ? payment.telegram_payment_charge_id
        : undefined,
  };
}

async function secureEquals(left: string, right: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  const toHex = (buffer: ArrayBuffer) =>
    Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return constantTimeEqual(toHex(leftHash), toHex(rightHash));
}

async function answerPreCheckout(env: Env, query: PreCheckoutQuery, valid: boolean): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new HttpError(503, "Telegram bot credentials are not configured");
  }
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/answerPreCheckoutQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pre_checkout_query_id: query.id,
      ok: valid,
      ...(valid ? {} : { error_message: "Заказ больше недоступен" }),
    }),
    signal: AbortSignal.timeout(5_000),
  });
  const body = (await response.json()) as { ok?: boolean };
  if (!response.ok || !body.ok) throw new HttpError(502, "Telegram pre-checkout response failed");
}

export async function handleTelegramWebhook(request: Request, env: Env): Promise<{ ok: true; ignored?: true }> {
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    throw new HttpError(503, "Telegram webhook secret is not configured");
  }
  const receivedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!receivedSecret || !(await secureEquals(receivedSecret, env.TELEGRAM_WEBHOOK_SECRET))) {
    throw new HttpError(401, "Invalid Telegram webhook secret");
  }

  const payload = asRecord(await readJsonBody(request));
  if (!payload) throw new HttpError(400, "Telegram update must be an object");

  if (Object.hasOwn(payload, "pre_checkout_query")) {
    const query = parsePreCheckout(payload.pre_checkout_query);
    if (!query) throw new HttpError(400, "Malformed pre-checkout query");
    const valid =
      query.currency === "XTR" &&
      query.totalAmount === LEARNING_PLAN_PRICE_STARS &&
      Boolean(query.invoicePayload) &&
      (await hasPendingOrder(env, query.invoicePayload!, String(query.userId)));
    await answerPreCheckout(env, query, valid);
  }

  const payment = parseSuccessfulPayment(payload);
  if (payment) {
    // A valid secret only proves the update came from Telegram. Invalid payment
    // data is not retryable: acknowledge it and leave the order untouched.
    if (
      !payment.userId ||
      payment.currency !== "XTR" ||
      payment.totalAmount !== LEARNING_PLAN_PRICE_STARS ||
      !payment.invoicePayload ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payment.invoicePayload) ||
      !payment.chargeId
    ) {
      return { ok: true, ignored: true };
    }

    const applied = await confirmPayment(
      env,
      payment.invoicePayload,
      payment.chargeId,
      payment.userId,
    );
    if (!applied) return { ok: true, ignored: true };
  }

  return { ok: true };
}
