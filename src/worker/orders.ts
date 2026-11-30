import { buildLearningPlan, type LearningPlanInput } from "../../packages/domain/src/learning-plan";
import type { Env } from "../types/env";
import { HttpError, readJsonBody } from "./http";

export const LEARNING_PLAN_PRICE_STARS = 100;

interface OrderRow {
  id: string;
  status: string;
  input: string;
  result: string | null;
  failure_reason: string | null;
  created_at: string;
  payment_charge_id: string | null;
}

interface StoredOrder {
  id: string;
  status: string;
  input: LearningPlanInput;
  createdAt: string;
  result: ReturnType<typeof buildLearningPlan> | null;
  failureReason: string | null;
}

const orderColumns = "id, status, input, result, failure_reason, created_at, payment_charge_id";

function parseOrderInput(value: unknown): LearningPlanInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HttpError(400, "Order input must be an object");
  }
  const input = value as Record<string, unknown>;
  if (typeof input.skill !== "string" || input.skill.length < 2 || input.skill.length > 48) {
    throw new HttpError(400, "Поле skill должно содержать от 2 до 48 символов");
  }
  if (!["beginner", "intermediate", "advanced"].includes(String(input.level))) {
    throw new HttpError(400, "Поле level должно быть beginner, intermediate или advanced");
  }
  if (typeof input.goal !== "string" || input.goal.length < 8 || input.goal.length > 180) {
    throw new HttpError(400, "Поле goal должно содержать от 8 до 180 символов");
  }
  if (
    typeof input.deadlineDays !== "number" ||
    !Number.isInteger(input.deadlineDays) ||
    input.deadlineDays < 7 ||
    input.deadlineDays > 90
  ) {
    throw new HttpError(400, "Поле deadlineDays должно быть целым числом от 7 до 90");
  }
  if (
    typeof input.hoursPerWeek !== "number" ||
    !Number.isInteger(input.hoursPerWeek) ||
    input.hoursPerWeek < 1 ||
    input.hoursPerWeek > 12
  ) {
    throw new HttpError(400, "Поле hoursPerWeek должно быть целым числом от 1 до 12");
  }
  return {
    skill: input.skill,
    level: String(input.level),
    goal: input.goal,
    deadlineDays: input.deadlineDays,
    hoursPerWeek: input.hoursPerWeek,
  };
}

function toStoredOrder(row: OrderRow): StoredOrder {
  return {
    id: row.id,
    status: row.status,
    input: JSON.parse(row.input) as LearningPlanInput,
    createdAt: row.created_at,
    result: row.result ? (JSON.parse(row.result) as StoredOrder["result"]) : null,
    failureReason: row.failure_reason,
  };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadOrderForUser(env: Env, userId: string, orderId: string): Promise<StoredOrder | null> {
  const row = await env.DB.prepare(
    `SELECT ${orderColumns} FROM orders WHERE user_id = ? AND id = ?`,
  ).bind(userId, orderId).first<OrderRow>();
  return row ? toStoredOrder(row) : null;
}

async function createStarsInvoice(botToken: string, orderId: string): Promise<string> {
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
  const body = (await response.json()) as { ok?: boolean; result?: string };
  if (!response.ok || !body.ok || typeof body.result !== "string") {
    throw new Error("Telegram did not create an invoice link");
  }
  return body.result;
}

async function withPaymentLink(env: Env, order: StoredOrder) {
  if (order.status !== "pending_payment") return { ...order, payment: { status: "already_processed" as const } };
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new HttpError(503, "Telegram Stars payments are not configured on this server");
  }
  try {
    const url = await createStarsInvoice(env.TELEGRAM_BOT_TOKEN, order.id);
    return { ...order, payment: { status: "invoice_created" as const, url } };
  } catch {
    throw new HttpError(
      502,
      "Заказ сохранён, но Telegram не создал ссылку оплаты. Повтори запрос с тем же ключом.",
    );
  }
}

export async function createOrder(request: Request, env: Env, userId: string) {
  const idempotencyKey = request.headers.get("x-idempotency-key");
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new HttpError(400, "A valid X-Idempotency-Key header is required");
  }
  const input = parseOrderInput(await readJsonBody(request));
  const requestHash = await sha256(JSON.stringify(input));

  const existing = await env.DB.prepare(
    "SELECT response, request_hash, order_id FROM idempotency_keys WHERE user_id = ? AND key = ?",
  ).bind(userId, idempotencyKey).first<{ response: string; request_hash: string; order_id: string | null }>();

  if (existing) {
    if (existing.request_hash !== requestHash) {
      throw new HttpError(409, "Idempotency key was already used with a different request");
    }
    if (existing.order_id) {
      const order = await loadOrderForUser(env, userId, existing.order_id);
      if (order) return withPaymentLink(env, order);
    }
  }

  const orderId = crypto.randomUUID();
  const response = JSON.stringify({ id: orderId });
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO idempotency_keys (user_id, key, request_hash, response)
         VALUES (?, ?, ?, ?)`,
      ).bind(userId, idempotencyKey, requestHash, response),
      env.DB.prepare(
        `INSERT INTO orders (id, user_id, status, input)
         VALUES (?, ?, 'pending_payment', ?)`,
      ).bind(orderId, userId, JSON.stringify(input)),
      env.DB.prepare(
        "UPDATE idempotency_keys SET order_id = ? WHERE user_id = ? AND key = ?",
      ).bind(orderId, userId, idempotencyKey),
    ]);
  } catch (error) {
    const raced = await env.DB.prepare(
      "SELECT request_hash, order_id FROM idempotency_keys WHERE user_id = ? AND key = ?",
    ).bind(userId, idempotencyKey).first<{ request_hash: string; order_id: string | null }>();
    if (!raced || raced.request_hash !== requestHash || !raced.order_id) throw error;
    const order = await loadOrderForUser(env, userId, raced.order_id);
    if (order) return withPaymentLink(env, order);
    throw error;
  }

  const row = await env.DB.prepare(
    `SELECT ${orderColumns} FROM orders WHERE id = ?`,
  ).bind(orderId).first<OrderRow>();
  if (!row) throw new Error("Order was not saved");
  return withPaymentLink(env, toStoredOrder(row));
}

export async function listOrders(env: Env, userId: string) {
  const rows = await env.DB.prepare(
    `SELECT ${orderColumns} FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
  ).bind(userId).all<OrderRow>();
  return (rows.results ?? []).map(toStoredOrder);
}

export async function getOrder(env: Env, userId: string, orderId: string) {
  const order = await loadOrderForUser(env, userId, orderId);
  if (!order) throw new HttpError(404, "Order not found");
  return order;
}

export async function hasPendingOrder(env: Env, orderId: string, userId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT 1 AS present FROM orders WHERE id = ? AND user_id = ? AND status = 'pending_payment'",
  ).bind(orderId, userId).first<{ present: number }>();
  return row?.present === 1;
}

export async function confirmPayment(
  env: Env,
  orderId: string,
  chargeId: string,
  userId: string,
): Promise<boolean> {
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE orders
       SET status = 'queued', payment_charge_id = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ? AND status = 'pending_payment'
       RETURNING id`,
    ).bind(chargeId, orderId, userId),
    env.DB.prepare(
      `INSERT INTO order_events (order_id, event_type, payload)
       SELECT ?, 'payment.confirmed', ?
       WHERE EXISTS (
         SELECT 1 FROM orders WHERE id = ? AND payment_charge_id = ? AND status = 'queued'
       )`,
    ).bind(orderId, JSON.stringify({ chargeId }), orderId, chargeId),
    env.DB.prepare(
      `INSERT OR IGNORE INTO outbox_events (aggregate_id, event_type, payload)
       SELECT ?, 'payment.confirmed', ?
       WHERE EXISTS (
         SELECT 1 FROM orders WHERE id = ? AND payment_charge_id = ? AND status = 'queued'
       )`,
    ).bind(orderId, JSON.stringify({ orderId }), orderId, chargeId),
  ]);

  const updated = results[0]?.results?.length ? true : false;
  if (!updated) {
    const current = await env.DB.prepare(
      "SELECT payment_charge_id FROM orders WHERE id = ? AND user_id = ?",
    ).bind(orderId, userId).first<{ payment_charge_id: string | null }>();
    return current?.payment_charge_id === chargeId;
  }

  try {
    await env.QUEUE.send({ orderId });
    await markOutboxPublished(env, orderId);
  } catch {
    // The outbox relay will publish the same event on the next cron tick.
  }
  return true;
}

async function markOutboxPublished(env: Env, orderId: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE outbox_events SET published_at = datetime('now')
     WHERE aggregate_id = ? AND event_type = 'payment.confirmed' AND published_at IS NULL`,
  ).bind(orderId).run();
}

export type OrderProcessingResult = "done" | "skip" | "retry";

export async function processOrder(env: Env, orderId: string): Promise<OrderProcessingResult> {
  const existing = await env.DB.prepare(
    "SELECT id, status, input FROM orders WHERE id = ?",
  ).bind(orderId).first<{ id: string; status: string; input: string }>();
  if (!existing) return "skip";
  if (existing.status === "completed" || existing.status === "refunded" || existing.status === "pending_payment") {
    return "skip";
  }

  const claimToken = crypto.randomUUID();
  const claimed = await env.DB.prepare(
    `UPDATE orders
     SET status = 'processing', failure_reason = NULL, processing_token = ?, updated_at = datetime('now')
     WHERE id = ?
       AND (status IN ('queued', 'failed')
         OR (status = 'processing' AND updated_at < datetime('now', '-2 minutes')))
     RETURNING id`,
  ).bind(claimToken, orderId).first<{ id: string }>();
  if (!claimed) return "retry";

  try {
    const plan = buildLearningPlan(JSON.parse(existing.input) as LearningPlanInput);
    const saved = await env.DB.prepare(
      `UPDATE orders
       SET status = 'completed', result = ?, failure_reason = NULL, processing_token = NULL,
           updated_at = datetime('now')
       WHERE id = ? AND status = 'processing' AND processing_token = ?
       RETURNING id`,
    ).bind(JSON.stringify(plan), orderId, claimToken).first<{ id: string }>();
    if (!saved) throw new Error("Order is no longer processing");
    await env.DB.prepare(
      "INSERT INTO order_events (order_id, event_type, payload) VALUES (?, 'generation.completed', ?)",
    ).bind(orderId, JSON.stringify({ milestoneCount: plan.milestones.length })).run();
    return "done";
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown generation error";
    await env.DB.prepare(
      `UPDATE orders
       SET status = 'failed', failure_reason = ?, processing_token = NULL, updated_at = datetime('now')
       WHERE id = ? AND status = 'processing' AND processing_token = ?`,
    ).bind(reason.slice(0, 500), orderId, claimToken).run();
    throw error;
  }
}

export async function relayOutbox(env: Env): Promise<number> {
  const pending = await env.DB.prepare(
    `SELECT id, aggregate_id FROM outbox_events
     WHERE published_at IS NULL
       AND (claimed_at IS NULL OR claimed_at < datetime('now', '-1 minute'))
     ORDER BY id LIMIT 50`,
  ).all<{ id: number; aggregate_id: string }>();

  let published = 0;
  for (const event of pending.results ?? []) {
    const claimToken = crypto.randomUUID();
    const claimed = await env.DB.prepare(
      `UPDATE outbox_events
       SET claimed_at = datetime('now'), claim_token = ?
       WHERE id = ? AND published_at IS NULL
         AND (claimed_at IS NULL OR claimed_at < datetime('now', '-1 minute'))
       RETURNING id`,
    ).bind(claimToken, event.id).first<{ id: number }>();
    if (!claimed) continue;
    try {
      await env.QUEUE.send({ orderId: event.aggregate_id });
      await env.DB.prepare(
        `UPDATE outbox_events
         SET published_at = datetime('now'), claimed_at = NULL, claim_token = NULL
         WHERE id = ? AND claim_token = ?`,
      ).bind(event.id, claimToken).run();
      published += 1;
    } catch {
      await env.DB.prepare(
        `UPDATE outbox_events SET claimed_at = NULL, claim_token = NULL
         WHERE id = ? AND published_at IS NULL AND claim_token = ?`,
      ).bind(event.id, claimToken).run();
    }
  }
  return published;
}
