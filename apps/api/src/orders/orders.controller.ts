import { Body, Controller, Get, Headers, Param, Post, Req, UseGuards } from "@nestjs/common";
import { Request } from "express";
import { CreateOrderDto } from "./create-order.dto";
import { OrdersService } from "./orders.service";
import { TelegramAuthGuard } from "../telegram/telegram-auth.guard";

@Controller("orders")
@UseGuards(TelegramAuthGuard)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  create(
    @Headers("x-idempotency-key") idempotencyKey: string,
    @Req() request: Request & { telegramUserId: string },
    @Body() input: CreateOrderDto,
  ) {
    return this.orders.create(request.telegramUserId, idempotencyKey, input);
  }

  @Get()
  list(@Req() request: Request & { telegramUserId: string }) {
    return this.orders.list(request.telegramUserId);
  }

  @Get(":orderId")
  get(@Req() request: Request & { telegramUserId: string }, @Param("orderId") orderId: string) {
    return this.orders.getForUser(request.telegramUserId, orderId);
  }
}
