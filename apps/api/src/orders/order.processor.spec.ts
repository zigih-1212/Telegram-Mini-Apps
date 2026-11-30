import { describe, expect, it, vi } from "vitest";
import { OrderProcessor } from "./order.processor";

const input = {
  skill: "SQL",
  level: "beginner",
  goal: "Build a portfolio project",
  deadlineDays: 14,
  hoursPerWeek: 5,
};

function job(name = "generate-learning-plan") {
  return { name, data: { orderId: "order-1" } } as never;
}

describe("OrderProcessor", () => {
  it("stores one deterministic plan after it claims a paid order", async () => {
    const orders = {
      loadPaidOrder: vi.fn(async () => ({ id: "order-1", input })),
      markProcessing: vi.fn(async () => true),
      savePlan: vi.fn(async (_orderId: string, _claimToken: string, _plan: unknown) => undefined),
      markGenerationFailed: vi.fn(async () => undefined),
    };
    const processor = new OrderProcessor(orders as never);

    await processor.process(job());

    expect(orders.markProcessing).toHaveBeenCalledOnce();
    expect(orders.savePlan).toHaveBeenCalledOnce();
    expect(orders.savePlan).toHaveBeenCalledWith("order-1", expect.any(String), expect.objectContaining({
      skill: "SQL", goal: input.goal, weeks: 2,
    }));
    expect(orders.markGenerationFailed).not.toHaveBeenCalled();
  });

  it("does not generate or write when another worker holds the order claim", async () => {
    const orders = {
      loadPaidOrder: vi.fn(async () => ({ id: "order-1", input })),
      markProcessing: vi.fn(async () => false),
      savePlan: vi.fn(),
      markGenerationFailed: vi.fn(),
    };
    const processor = new OrderProcessor(orders as never);

    await expect(processor.process(job())).rejects.toThrow("already claimed");
    expect(orders.savePlan).not.toHaveBeenCalled();
    expect(orders.markGenerationFailed).not.toHaveBeenCalled();
  });

  it("ignores a repeated job after the order is already complete", async () => {
    const orders = {
      loadPaidOrder: vi.fn(async () => null),
      markProcessing: vi.fn(),
      savePlan: vi.fn(),
      markGenerationFailed: vi.fn(),
    };
    const processor = new OrderProcessor(orders as never);

    await expect(processor.process(job())).resolves.toBeUndefined();
    expect(orders.markProcessing).not.toHaveBeenCalled();
  });
});
