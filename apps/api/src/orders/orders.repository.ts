import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { Pool, PoolClient } from "pg";
import { DATABASE_POOL } from "../platform/database.module";
import { CreateOrderDto } from "./create-order.dto";
import { LearningPlan } from "@skillforge/domain";

export interface StoredOrder {
  id: string;
  status: string;
  input: CreateOrderDto;
  createdAt: string;
  result?: LearningPlan | null;
  failureReason?: string | null;
}

@Injectable()
export class OrdersRepository {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  async createIdempotently(userId: string, key: string, input: CreateOrderDto): Promise<StoredOrder> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO idempotency_keys(user_id, key, response) VALUES ($1, $2, '{}'::jsonb) ON CONFLICT (user_id, key) DO NOTHING",
        [userId, key],
      );
      const existing = await client.query<{ response: StoredOrder; request_hash: string }>(
        "SELECT response, request_hash FROM idempotency_keys WHERE user_id = $1 AND key = $2 FOR UPDATE",
        [userId, key],
      );
      if (existing.rows[0]?.response && Object.keys(existing.rows[0].response).length > 0) {
        if (existing.rows[0].request_hash !== this.hashRequest(input)) {
          throw new Error("Idempotency key was already used with a different request");
        }
        await client.query("COMMIT");
        return existing.rows[0].response;
      }
      await client.query(
        "UPDATE idempotency_keys SET request_hash = $3 WHERE user_id = $1 AND key = $2",
        [userId, key, this.hashRequest(input)],
      );
      const created = await this.insertOrder(client, userId, input);
      await client.query(
        "UPDATE idempotency_keys SET response = $3::jsonb, order_id = $4 WHERE user_id = $1 AND key = $2",
        [userId, key, JSON.stringify(created), created.id],
      );
      await client.query("COMMIT");
      return created;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listForUser(userId: string): Promise<StoredOrder[]> {
    const result = await this.pool.query<StoredOrder>(
      "SELECT id, status, input, result, failure_reason AS \"failureReason\", created_at AS \"createdAt\" FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50",
      [userId],
    );
    return result.rows;
  }

  async findForUser(userId: string, orderId: string): Promise<StoredOrder | null> {
    const result = await this.pool.query<StoredOrder>(
      "SELECT id, status, input, result, failure_reason AS \"failureReason\", created_at AS \"createdAt\" FROM orders WHERE user_id = $1 AND id = $2",
      [userId, orderId],
    );
    return result.rows[0] ?? null;
  }

  async markPaymentConfirmed(orderId: string, chargeId: string, userId: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '1500ms'");
      const previous = await client.query<{ payment_charge_id: string | null }>(
        "SELECT payment_charge_id FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE",
        [orderId, userId],
      );
      if (previous.rows[0]?.payment_charge_id) {
        const sameCharge = previous.rows[0].payment_charge_id === chargeId;
        await client.query("COMMIT");
        return sameCharge;
      }
      const updated = await client.query(
        "UPDATE orders SET status = 'queued', payment_charge_id = $2, updated_at = now() WHERE id = $1 AND user_id = $3 AND status = 'pending_payment' RETURNING id",
        [orderId, chargeId, userId],
      );
      if (updated.rowCount === 0) {
        await client.query("COMMIT");
        return false;
      }
      await client.query(
        "INSERT INTO order_events(order_id, event_type, payload) VALUES ($1, 'payment.confirmed', $2::jsonb)",
        [orderId, JSON.stringify({ chargeId })],
      );
      await client.query(
        "INSERT INTO outbox_events(aggregate_id, event_type, payload) VALUES ($1, 'payment.confirmed', $2::jsonb)",
        [orderId, JSON.stringify({ orderId })],
      );
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async publishOutboxBatch(publish: (orderId: string) => Promise<void>): Promise<number> {
    const client = await this.pool.connect();
    const claimToken = randomUUID();
    let pending: Array<{ id: string; aggregate_id: string; payload: { orderId: string } }> = [];
    try {
      await client.query("BEGIN");
      const selected = await client.query(
        "SELECT id, aggregate_id, payload FROM outbox_events WHERE published_at IS NULL AND (claimed_at IS NULL OR claimed_at < now() - interval '1 minute') ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED",
      );
      pending = selected.rows;
      if (pending.length) {
        await client.query("UPDATE outbox_events SET claimed_at = now(), claim_token = $2 WHERE id = ANY($1::bigint[])", [pending.map((event) => event.id), claimToken]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    let published = 0;
    for (const [index, event] of pending.entries()) {
      try {
        await publish(event.payload.orderId);
        const marked = await this.pool.query(
          "UPDATE outbox_events SET published_at = now(), claimed_at = NULL, claim_token = NULL WHERE id = $1 AND claim_token = $2",
          [event.id, claimToken],
        );
        if (marked.rowCount === 1) published += 1;
      } catch (error) {
        await this.pool.query(
          "UPDATE outbox_events SET claimed_at = NULL, claim_token = NULL WHERE id = ANY($1::bigint[]) AND published_at IS NULL AND claim_token = $2",
          [pending.slice(index).map(({ id }) => id), claimToken],
        );
        throw error;
      }
    }
    return published;
  }

  async loadPaidOrder(orderId: string): Promise<{ id: string; input: CreateOrderDto } | null> {
    const result = await this.pool.query<{ id: string; input: CreateOrderDto }>(
      "SELECT id, input FROM orders WHERE id = $1 AND status IN ('queued', 'failed', 'processing')",
      [orderId],
    );
    return result.rows[0] ?? null;
  }

  async savePlan(orderId: string, claimToken: string, plan: LearningPlan): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        "UPDATE orders SET status = 'completed', result = $2::jsonb, failure_reason = NULL, processing_token = NULL, updated_at = now() WHERE id = $1 AND status = 'processing' AND processing_token = $3::uuid",
        [orderId, JSON.stringify(plan), claimToken],
      );
      if (updated.rowCount !== 1) throw new Error("Order is not processing");
      await client.query(
        "INSERT INTO order_events(order_id, event_type, payload) VALUES ($1, 'generation.completed', $2::jsonb)",
        [orderId, JSON.stringify({ milestoneCount: plan.milestones.length, claimToken })],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async markProcessing(orderId: string, claimToken: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        "UPDATE orders SET status = 'processing', failure_reason = NULL, processing_token = $2::uuid, updated_at = now() WHERE id = $1 AND (status IN ('queued', 'failed') OR (status = 'processing' AND updated_at < now() - interval '2 minutes')) RETURNING id",
        [orderId, claimToken],
      );
      if (result.rowCount === 1) {
        await client.query(
          "INSERT INTO order_events(order_id, event_type, payload) VALUES ($1, 'generation.started', $2::jsonb)",
          [orderId, JSON.stringify({ claimToken })],
        );
      }
      await client.query("COMMIT");
      return result.rowCount === 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async markGenerationFailed(orderId: string, claimToken: string, reason: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        "UPDATE orders SET status = 'failed', failure_reason = $3, processing_token = NULL, updated_at = now() WHERE id = $1 AND status = 'processing' AND processing_token = $2::uuid RETURNING id",
        [orderId, claimToken, reason.slice(0, 500)],
      );
      if (updated.rowCount === 1) {
        await client.query(
          "INSERT INTO order_events(order_id, event_type, payload) VALUES ($1, 'generation.failed', $2::jsonb)",
          [orderId, JSON.stringify({ reason: reason.slice(0, 500), claimToken })],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async findPendingPayment(orderId: string, userId: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '1500ms'");
      const result = await client.query(
        "SELECT 1 FROM orders WHERE id = $1 AND user_id = $2 AND status = 'pending_payment'",
        [orderId, userId],
      );
      await client.query("COMMIT");
      return result.rowCount === 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async insertOrder(client: PoolClient, userId: string, input: CreateOrderDto): Promise<StoredOrder> {
    const result = await client.query<StoredOrder>(
      "INSERT INTO orders(user_id, status, input) VALUES ($1, 'pending_payment', $2::jsonb) RETURNING id, status, input, created_at AS \"createdAt\"",
      [userId, JSON.stringify(input)],
    );
    return result.rows[0];
  }

  private hashRequest(input: CreateOrderDto): string {
    const canonicalInput = {
      skill: input.skill,
      level: input.level,
      goal: input.goal,
      deadlineDays: input.deadlineDays,
      hoursPerWeek: input.hoursPerWeek,
    };
    return createHash("sha256").update(JSON.stringify(canonicalInput)).digest("hex");
  }
}
