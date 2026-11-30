export interface Env {
  DB: D1Database;
  QUEUE: Queue<OrderQueueMessage>;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  WEB_ORIGIN: string;
  DEV_AUTH_ENABLED?: string;
}

export interface OrderQueueMessage {
  orderId: string;
}
