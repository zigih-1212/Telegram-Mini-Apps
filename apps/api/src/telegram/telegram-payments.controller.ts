import { BadRequestException, Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { OrdersService } from "../orders/orders.service";
import { LEARNING_PLAN_PRICE_STARS, validateStarsPayment } from "./payment-validation";

interface TelegramPreCheckoutQuery {
  id?: string;
  from?: { id?: number };
  currency?: string;
  total_amount?: number;
  invoice_payload?: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function parsePreCheckout(value: unknown): TelegramPreCheckoutQuery | undefined {
  const query = asRecord(value);
  if (typeof query?.id !== "string" || typeof query.from !== "object" || query.from === null) return undefined;
  const from = asRecord(query.from);
  if (typeof from?.id !== "number" || !Number.isSafeInteger(from.id) || from.id < 1) return undefined;
  return {
    id: query.id,
    from: { id: from.id },
    currency: typeof query.currency === "string" ? query.currency : undefined,
    total_amount: typeof query.total_amount === "number" ? query.total_amount : undefined,
    invoice_payload: typeof query.invoice_payload === "string" ? query.invoice_payload : undefined,
  };
}

function parseSuccessfulPayment(value: unknown) {
  const update = asRecord(value);
  const message = asRecord(update?.message);
  const from = asRecord(message?.from);
  const payment = asRecord(message?.successful_payment);
  if (!payment) return undefined;
  return {
    userId: typeof from?.id === "number" ? String(from.id) : undefined,
    payment: {
      currency: typeof payment.currency === "string" ? payment.currency : undefined,
      total_amount: typeof payment.total_amount === "number" ? payment.total_amount : undefined,
      invoice_payload: typeof payment.invoice_payload === "string" ? payment.invoice_payload : undefined,
      telegram_payment_charge_id: typeof payment.telegram_payment_charge_id === "string"
        ? payment.telegram_payment_charge_id
        : undefined,
    },
  };
}

@Controller("telegram/webhook")
export class TelegramPaymentsController {
  constructor(private readonly config: ConfigService, private readonly orders: OrdersService) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Headers("x-telegram-bot-api-secret-token") secret: string | undefined,
    @Body() update: unknown,
  ) {
    if (!this.orders.paymentWebhookSecretMatches(secret)) throw new UnauthorizedException();

    const payload = asRecord(update);
    if (payload && Object.hasOwn(payload, "pre_checkout_query")) {
      const preCheckout = parsePreCheckout(payload.pre_checkout_query);
      if (!preCheckout) throw new BadRequestException("Malformed pre-checkout query");
      await this.answerPreCheckout(preCheckout);
    }

    const successfulPayment = parseSuccessfulPayment(payload);
    if (successfulPayment) {
      if (!successfulPayment.userId) throw new BadRequestException("Payment update has no Telegram user");
      let validated: ReturnType<typeof validateStarsPayment>;
      try {
        validated = validateStarsPayment(successfulPayment.payment, LEARNING_PLAN_PRICE_STARS);
      } catch (error) {
        throw new BadRequestException(error instanceof Error ? error.message : "Invalid Telegram payment");
      }
      const applied = await this.orders.markPaymentConfirmed(validated.orderId, validated.chargeId, successfulPayment.userId);
      if (!applied) throw new BadRequestException("Payment was not applied; order state or charge id conflicts");
    }
    return { ok: true };
  }

  private async answerPreCheckout(query: TelegramPreCheckoutQuery): Promise<void> {
    const orderId = query.invoice_payload;
    let valid = false;
    if (orderId && query.from?.id && query.currency === "XTR" && query.total_amount === LEARNING_PLAN_PRICE_STARS) {
      try {
        valid = await this.orders.hasPendingOrder(orderId, String(query.from.id));
      } catch {
        // Fail closed, but still answer Telegram before its pre-checkout deadline.
      }
    }
    const token = this.config.get<string>("TELEGRAM_BOT_TOKEN");
    if (!token || !query.id) throw new BadRequestException("Telegram pre-checkout cannot be answered without configured bot credentials");
    const response = await fetch(`https://api.telegram.org/bot${token}/answerPreCheckoutQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pre_checkout_query_id: query.id, ok: valid, ...(!valid ? { error_message: "Order is no longer available" } : {}) }),
      signal: AbortSignal.timeout(5_000),
    });
    let result: { ok?: boolean };
    try {
      result = await response.json() as { ok?: boolean };
    } catch {
      throw new Error("Telegram pre-checkout response was not valid JSON");
    }
    if (!response.ok || !result.ok) {
      throw new BadRequestException("Telegram pre-checkout response failed");
    }
  }
}
