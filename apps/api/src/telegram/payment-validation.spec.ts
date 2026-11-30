import { describe, expect, it } from "vitest";
import { validateStarsPayment } from "./payment-validation";

const valid = {
  currency: "XTR",
  total_amount: 100,
  invoice_payload: "1a2b3c4d-5e6f-4a2b-9c8d-123456789abc",
  telegram_payment_charge_id: "charge-1",
};

describe("validateStarsPayment", () => {
  it("accepts only a matching Stars payment and extracts its durable identifiers", () => {
    expect(validateStarsPayment(valid, 100)).toEqual({
      orderId: valid.invoice_payload,
      chargeId: valid.telegram_payment_charge_id,
    });
  });

  it("rejects a payment with the wrong amount", () => {
    expect(() => validateStarsPayment({ ...valid, total_amount: 99 }, 100)).toThrow("amount does not match");
  });

  it("rejects a payment in another currency", () => {
    expect(() => validateStarsPayment({ ...valid, currency: "USD" }, 100)).toThrow("currency must be XTR");
  });

  it("rejects malformed invoice payloads", () => {
    expect(() => validateStarsPayment({ ...valid, invoice_payload: "------------------------------------" }, 100))
      .toThrow("Invoice payload must contain an order UUID");
  });
});
