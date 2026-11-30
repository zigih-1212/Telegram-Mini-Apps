import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { BullModule } from "@nestjs/bullmq";
import { OrdersModule } from "./orders/orders.module";
import { DatabaseModule } from "./platform/database.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: { url: config.get<string>("REDIS_URL", "redis://localhost:6379") },
      }),
    }),
    DatabaseModule,
    OrdersModule,
  ],
})
export class AppModule {}
