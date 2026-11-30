export interface SuccessfulPaymentPayload {
  currency?: string;
  total_amount?: number;
  invoice_payload?: string;
  telegram_payment_charge_id?: string;
}

export interface ValidatedStarsPayment {
  orderId: string;
  chargeId: string;
}

export const LEARNING_PLAN_PRICE_STARS = 100;

export function validateStarsPayment(
  payment: SuccessfulPaymentPayload,
  expectedAmount: number,
): ValidatedStarsPayment {
  if (payment.currency !== "XTR") throw new Error("Payment currency must be XTR");
  if (payment.total_amount !== expectedAmount) throw new Error("Payment amount does not match the order");
  if (!payment.invoice_payload || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payment.invoice_payload)) {
    throw new Error("Invoice payload must contain an order UUID");
  }
  if (!payment.telegram_payment_charge_id) throw new Error("Telegram charge id is required");
  return { orderId: payment.invoice_payload, chargeId: payment.telegram_payment_charge_id };
}
