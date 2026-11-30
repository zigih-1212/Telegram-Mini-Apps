import { BadGatewayException, BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { createHash, timingSafeEqual } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { CreateOrderDto } from "./create-order.dto";
import { OrdersRepository } from "./orders.repository";
import { LearningPlan } from "@skillforge/domain";
import { StoredOrder } from "./orders.repository";
import { LEARNING_PLAN_PRICE_STARS } from "../telegram/payment-validation";

@Injectable()
export class OrdersService {
  constructor(
    private readonly repository: OrdersRepository,
    @InjectQueue("order-generation") private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async create(userId: string, idempotencyKey: string, input: CreateOrderDto) {
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw new BadRequestException("A valid X-Idempotency-Key header is required");
    }
    let order: StoredOrder;
    try {
      order = await this.repository.createIdempotently(userId, idempotencyKey, input);
    } catch (error) {
      if (error instanceof Error && error.message === "Idempotency key was already used with a different request") {
        throw new ConflictException(error.message);
      }
      throw error;
    }
    const current = await this.repository.findForUser(userId, order.id) ?? order;
    const botToken = this.config.get<string>("TELEGRAM_BOT_TOKEN");
    if (!botToken) throw new ServiceUnavailableException("Telegram Stars payments are not configured on this server");
    if (current.status !== "pending_payment") return { ...current, payment: { status: "already_processed" } };
    try {
      const invoice = await this.createStarsInvoice(botToken, current.id);
      return { ...current, payment: { status: "invoice_created", url: invoice } };
    } catch (error) {
      throw new BadGatewayException("Заказ сохранён, но Telegram не создал ссылку оплаты. Повтори запрос с тем же ключом.", { cause: error });
    }
  }

  list(userId: string) {
    return this.repository.listForUser(userId);
  }

  async getForUser(userId: string, orderId: string) {
    const order = await this.repository.findForUser(userId, orderId);
    if (!order) throw new NotFoundException("Order not found");
    return order;
  }

  loadPaidOrder(orderId: string) {
    return this.repository.loadPaidOrder(orderId);
  }

  markProcessing(orderId: string, claimToken: string) {
    return this.repository.markProcessing(orderId, claimToken);
  }

  savePlan(orderId: string, claimToken: string, plan: LearningPlan) {
    return this.repository.savePlan(orderId, claimToken, plan);
  }

  markGenerationFailed(orderId: string, claimToken: string, reason: string) {
    return this.repository.markGenerationFailed(orderId, claimToken, reason);
  }

  markPaymentConfirmed(orderId: string, chargeId: string, userId: string): Promise<boolean> {
    return this.repository.markPaymentConfirmed(orderId, chargeId, userId);
  }

  async publishPendingOrders(): Promise<number> {
    return this.repository.publishOutboxBatch(async (orderId) => {
      await this.queue.add("generate-learning-plan", { orderId }, {
        jobId: `generate-${orderId}`,
        attempts: 5,
        backoff: { type: "exponential", delay: 125_000 },
        removeOnComplete: 500,
        removeOnFail: 1_000,
      });
    });
  }

  private async createStarsInvoice(botToken: string, orderId: string): Promise<string> {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/createInvoiceLink`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Персональный учебный маршрут",
        description: "Структурированный план обучения под твою цель",
        payload: orderId,
        provider_token: "",
        currency: "XTR",
        prices: [{ label: "Учебный маршрут", amount: LEARNING_PLAN_PRICE_STARS }],
      }),
      signal: AbortSignal.timeout(8_000),
    });
    const body = await response.json() as { ok?: boolean; result?: string };
    if (!response.ok || !body.ok || !body.result) throw new Error("Telegram did not create an invoice link");
    return body.result;
  }

  paymentWebhookSecretMatches(received: string | undefined): boolean {
    const expected = this.config.get<string>("TELEGRAM_WEBHOOK_SECRET");
    if (!expected || !received) return false;
    const actualHash = createHash("sha256").update(received).digest();
    const expectedHash = createHash("sha256").update(expected).digest();
    return timingSafeEqual(actualHash, expectedHash);
  }

  hasPendingOrder(orderId: string, userId: string): Promise<boolean> {
    return this.repository.findPendingPayment(orderId, userId);
  }
}
