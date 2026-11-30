import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";
import { OrdersRepository } from "./orders.repository";
import { OrderProcessor } from "./order.processor";
import { TelegramAuthGuard } from "../telegram/telegram-auth.guard";
import { TelegramPaymentsController } from "../telegram/telegram-payments.controller";
import { OutboxPublisher } from "./outbox.publisher";

@Module({
  imports: [BullModule.registerQueue({ name: "order-generation" })],
  controllers: [OrdersController, TelegramPaymentsController],
  providers: [OrdersService, OrdersRepository, OrderProcessor, OutboxPublisher, TelegramAuthGuard],
})
export class OrdersModule {}
