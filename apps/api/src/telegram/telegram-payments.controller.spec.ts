import { UnauthorizedException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TelegramPaymentsController } from "./telegram-payments.controller";
import { LEARNING_PLAN_PRICE_STARS } from "./payment-validation";

const orderId = "1a2b3c4d-5e6f-4a2b-9c8d-123456789abc";
const userId = 123456;

function setup() {
  const config = { get: vi.fn((key: string) => key === "TELEGRAM_BOT_TOKEN" ? "bot-token" : undefined) };
  const orders = {
    paymentWebhookSecretMatches: vi.fn((secret: string | undefined) => secret === "webhook-secret"),
    hasPendingOrder: vi.fn(async () => true),
    markPaymentConfirmed: vi.fn(async () => true),
  };
  return { controller: new TelegramPaymentsController(config as never, orders as never), config, orders };
}

describe("TelegramPaymentsController", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("rejects pre-checkout if the order lookup fails and answers Telegram fail-closed", async () => {
    const { controller, orders } = setup();
    orders.hasPendingOrder.mockRejectedValue(new Error("database unavailable"));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await controller.receive("webhook-secret", {
      pre_checkout_query: {
        id: "pre-checkout-2",
        from: { id: userId },
        currency: "XTR",
        total_amount: LEARNING_PLAN_PRICE_STARS,
        invoice_payload: orderId,
      },
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toMatchObject({ pre_checkout_query_id: "pre-checkout-2", ok: false });
  });

  it("requires the Telegram webhook secret before processing the update", async () => {
    const { controller, orders } = setup();
    await expect(controller.receive("wrong-secret", {})).rejects.toBeInstanceOf(UnauthorizedException);
    expect(orders.markPaymentConfirmed).not.toHaveBeenCalled();
  });

  it("answers valid pre-checkout only when owner and order match", async () => {
    const { controller, orders } = setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await controller.receive("webhook-secret", {
      pre_checkout_query: {
        id: "pre-checkout-1",
        from: { id: userId },
        currency: "XTR",
        total_amount: LEARNING_PLAN_PRICE_STARS,
        invoice_payload: orderId,
      },
    });

    expect(orders.hasPendingOrder).toHaveBeenCalledWith(orderId, String(userId));
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toMatchObject({ pre_checkout_query_id: "pre-checkout-1", ok: true });
  });

  it("applies a valid successful payment once through the idempotent order service", async () => {
    const { controller, orders } = setup();
    await controller.receive("webhook-secret", {
      message: {
        from: { id: userId },
        successful_payment: {
          currency: "XTR",
          total_amount: LEARNING_PLAN_PRICE_STARS,
          invoice_payload: orderId,
          telegram_payment_charge_id: "charge-1",
        },
      },
    });

    expect(orders.markPaymentConfirmed).toHaveBeenCalledWith(orderId, "charge-1", String(userId));
  });

  it("does not treat malformed pre-checkout updates as successful webhook deliveries", async () => {
    const { controller } = setup();
    await expect(controller.receive("webhook-secret", { pre_checkout_query: { id: "missing-from" } }))
      .rejects.toThrow("Malformed pre-checkout query");
  });

  it("returns a client error for a malformed successful-payment update", async () => {
    const { controller } = setup();

    await expect(controller.receive("webhook-secret", {
      message: {
        from: { id: userId },
        successful_payment: {
          currency: "USD",
          total_amount: LEARNING_PLAN_PRICE_STARS,
          invoice_payload: orderId,
          telegram_payment_charge_id: "charge-1",
        },
      },
    })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects payment state conflicts instead of acknowledging the webhook", async () => {
    const { controller, orders } = setup();
    orders.markPaymentConfirmed.mockResolvedValue(false);

    await expect(controller.receive("webhook-secret", {
      message: {
        from: { id: userId },
        successful_payment: {
          currency: "XTR",
          total_amount: LEARNING_PLAN_PRICE_STARS,
          invoice_payload: orderId,
          telegram_payment_charge_id: "charge-2",
        },
      },
    })).rejects.toMatchObject({ status: 400 });
  });
});
