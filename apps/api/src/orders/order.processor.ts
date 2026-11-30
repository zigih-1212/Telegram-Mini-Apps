import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Job } from "bullmq";
import { buildLearningPlan } from "@skillforge/domain";
import { OrdersService } from "./orders.service";
import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";

@Processor("order-generation")
@Injectable()
export class OrderProcessor extends WorkerHost {
  constructor(private readonly orders: OrdersService) { super(); }

  async process(job: Job<{ orderId: string }>): Promise<void> {
    if (job.name !== "generate-learning-plan") {
      throw new Error(`Unsupported order job: ${job.name}`);
    }
    const order = await this.orders.loadPaidOrder(job.data.orderId);
    if (!order) return;
    const claimToken = randomUUID();
    if (!await this.orders.markProcessing(order.id, claimToken)) {
      throw new Error(`Order ${order.id} is already claimed; retry after the worker lease expires.`);
    }
    try {
      const plan = buildLearningPlan(order.input);
      await this.orders.savePlan(order.id, claimToken, plan);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown generation error";
      await this.orders.markGenerationFailed(order.id, claimToken, reason);
      throw error instanceof Error ? error : new Error(reason);
    }
  }
}
