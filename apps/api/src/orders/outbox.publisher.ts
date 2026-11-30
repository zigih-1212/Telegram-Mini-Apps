import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { OrdersService } from "./orders.service";

@Injectable()
export class OutboxPublisher implements OnModuleInit {
  private readonly logger = new Logger(OutboxPublisher.name);
  private timer: NodeJS.Timeout | undefined;
  private activePublish: Promise<void> | undefined;

  constructor(private readonly orders: OrdersService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      if (!this.activePublish) {
        this.activePublish = this.publish().finally(() => {
          this.activePublish = undefined;
        });
      }
    }, 1_000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.activePublish;
  }

  private async publish(): Promise<void> {
    try {
      await this.orders.publishPendingOrders();
    } catch (error) {
      this.logger.error("Could not publish outbox batch", error instanceof Error ? error.stack : undefined);
    }
  }
}
