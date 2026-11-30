import { describe, expect, it } from "vitest";
import { transitionOrder } from "../src/order.js";

describe("order lifecycle", () => {
  it("queues delivery only after a confirmed payment", () => {
    expect(
      transitionOrder({ status: "pending_payment" }, {
        type: "payment_confirmed",
        chargeId: "charge-1",
      }),
    ).toEqual({ status: "queued", paymentChargeId: "charge-1" });
  });

  it("rejects a duplicate payment transition instead of resetting an order", () => {
    expect(() =>
      transitionOrder({ status: "queued", paymentChargeId: "charge-1" }, {
        type: "payment_confirmed",
        chargeId: "charge-1",
      }),
    ).toThrow("Cannot confirm payment for queued order");
  });

  it("allows a failed delivery to be retried without losing its payment", () => {
    expect(
      transitionOrder({ status: "failed", paymentChargeId: "charge-1" }, {
        type: "generation_started",
      }),
    ).toEqual({ status: "processing", paymentChargeId: "charge-1" });
  });

  it("makes a completed artifact immutable to a second completion", () => {
    expect(() =>
      transitionOrder({ status: "completed", artifactId: "artifact-1" }, {
        type: "generation_completed",
        artifactId: "artifact-2",
      }),
    ).toThrow("Cannot complete generation for completed order");
  });
});
