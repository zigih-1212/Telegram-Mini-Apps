export type OrderStatus =
  | "pending_payment"
  | "queued"
  | "processing"
  | "completed"
  | "failed"
  | "refunded";

export type OrderEvent =
  | { type: "payment_confirmed"; chargeId: string }
  | { type: "generation_started" }
  | { type: "generation_completed"; artifactId: string }
  | { type: "generation_failed"; reason: string }
  | { type: "refund_confirmed"; chargeId: string };

export type OrderTransition = {
  status: OrderStatus;
  artifactId?: string;
  failureReason?: string;
  paymentChargeId?: string;
};

export function transitionOrder(
  current: OrderTransition,
  event: OrderEvent,
): OrderTransition {
  switch (event.type) {
    case "payment_confirmed":
      if (current.status !== "pending_payment") {
        throw new Error(`Cannot confirm payment for ${current.status} order`);
      }
      return { status: "queued", paymentChargeId: event.chargeId };
    case "generation_started":
      if (current.status !== "queued" && current.status !== "failed") {
        throw new Error(`Cannot start generation for ${current.status} order`);
      }
      return { status: "processing", paymentChargeId: current.paymentChargeId };
    case "generation_completed":
      if (current.status !== "processing") {
        throw new Error(`Cannot complete generation for ${current.status} order`);
      }
      return {
        status: "completed",
        artifactId: event.artifactId,
        paymentChargeId: current.paymentChargeId,
      };
    case "generation_failed":
      if (current.status !== "processing") {
        throw new Error(`Cannot fail generation for ${current.status} order`);
      }
      return {
        status: "failed",
        failureReason: event.reason,
        paymentChargeId: current.paymentChargeId,
      };
    case "refund_confirmed":
      if (current.status !== "completed" && current.status !== "failed") {
        throw new Error(`Cannot refund ${current.status} order`);
      }
      return { status: "refunded", paymentChargeId: event.chargeId };
  }
}
