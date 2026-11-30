# SkillForge

> Демо-проект под вакансию Full-stack разработчика: Telegram Mini App для персональных учебных маршрутов.

Пользователь открывает Mini App из Telegram, описывает навык, цель и сроки, оплачивает сборку плана в Telegram Stars. После подтверждения оплаты фоновая задача собирает структурированный маршрут: недели, темы, практические результаты и оценку часов.

Репозиторий: [github.com/zigih-1212/Telegram-Mini-Apps](https://github.com/zigih-1212/Telegram-Mini-Apps)

**Демо:** [@demo_work_telegram_bot](https://t.me/demo_work_telegram_bot) — откройте бота и нажмите кнопку «SkillForge». Mini App работает внутри Telegram.

## Что умеет

- Авторизация через Telegram `initData` с проверкой HMAC-подписи.
- Создание заказа с идемпотентностью по `X-Idempotency-Key`.
- Оплата в Telegram Stars: счёт на 100 XTR, проверка `pre_checkout_query` и `successful_payment`.
- Подтверждение платежа одной транзакцией: статус заказа, событие и запись в outbox.
- Фоновая генерация учебного плана через очередь.
- История заказов и отображение готового маршрута в Mini App.
- Повторная доставка задач: outbox переживает падение между базой и очередью.

## Как это работает

```text
Telegram Mini App
      │  POST /api/orders + initData
      ▼
NestJS API ──────────────▶ PostgreSQL
      │                      │
      │  заказ + outbox      │
      ▼                      │
Outbox publisher ───────────┘
      │  job
      ▼
Redis / BullMQ ──▶ Worker ──▶ генерация плана ──▶ PostgreSQL
```

1. Mini App отправляет форму и получает ссылку на оплату.
2. Telegram присылает webhook после оплаты.
3. API проверяет сумму, валюту, заказ и `charge_id`, затем переводит заказ в `queued`.
4. Outbox publisher публикует задачу в BullMQ.
5. Worker собирает план и сохраняет результат.
6. Mini App показывает маршрут по неделям.

## Стек

**Backend:** NestJS 11, TypeScript, PostgreSQL, `pg`, Redis, BullMQ, transactional outbox.

**Frontend:** React 19, Vite, TypeScript.

**Общее:** npm workspaces, монорепозиторий, доменная логика в отдельном пакете, Vitest.

Генератор плана детерминированный и работает локально, без внешних LLM-запросов.

## Структура

```text
apps/
├── api/                    # NestJS API и worker
│   └── src/
│       ├── orders/         # заказы, платежи, outbox, обработка
│       ├── telegram/       # initData, webhook, проверка платежа
│       └── database/       # миграции PostgreSQL
└── web/                    # React Mini App
packages/
└── domain/                 # типы заказов и генератор плана
docker-compose.yml          # PostgreSQL и Redis для локального запуска
```

## Локальный запуск

Нужны Node.js 20+, PostgreSQL и Redis. Если установлен Docker, базы можно поднять одной командой:

```bash
npm install
npm run infra:up
```

Скопируйте `.env.example` в `.env` и заполните значения:

```dotenv
NODE_ENV=development
PORT=3000
WEB_ORIGIN=http://localhost:5173
DATABASE_URL=postgresql://skillforge:skillforge@localhost:5432/skillforge
REDIS_URL=redis://localhost:6379
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=
DEV_AUTH_ENABLED=true
```

`TELEGRAM_BOT_TOKEN` и `TELEGRAM_WEBHOOK_SECRET` нужны для реальных платежей. В локальной разработке без Telegram можно оставить токен пустым и работать с `DEV_AUTH_ENABLED=true`: API примет запросы под служебным пользователем. Этот режим отключён при `NODE_ENV=production`.

Примените миграции и запустите приложение:

```bash
npm run migrate --workspace @skillforge/api
npm run dev:api
npm run dev:web
```

Mini App: `http://localhost:5173`. API: `http://localhost:3000/api`.

## API

| Метод | Путь | Назначение |
| --- | --- | --- |
| `POST` | `/api/orders` | Создать заказ и ссылку на оплату |
| `GET` | `/api/orders` | История заказов пользователя |
| `GET` | `/api/orders/:id` | Один заказ |
| `POST` | `/api/telegram/webhook` | Платежные события Telegram |

Запросы к заказам требуют заголовок `X-Telegram-Init-Data`. Создание заказа дополнительно требует `X-Idempotency-Key`.

Пример тела заказа:

```json
{
  "skill": "TypeScript",
  "level": "intermediate",
  "goal": "Собрать production-сервис на NestJS",
  "deadlineDays": 60,
  "hoursPerWeek": 8
}
```

## Проверки

```bash
npm test
npm run typecheck
npm run build
```

Текущее покрытие — 26 тестов: доменная логика, проверка Telegram-подписи, платёжная валидация, webhook, auth guard и обработчик очереди. Тесты не требуют запущенных PostgreSQL и Redis, поэтому инфраструктурные сценарии проверяются отдельно.

## Ветки

- `main` — NestJS, PostgreSQL, Redis/BullMQ.
- `cf` — тот же сценарий на Cloudflare Workers, D1 и Queues. Инструкция по развёртыванию находится в `README-CF.md` в ветке `cf`.

Бизнес-правила и генератор плана общие для обеих версий.

## Ограничения

- Генератор плана детерминированный: это не LLM и не персональный подбор материалов.
- Платёжный сценарий требует публичного HTTPS-webhook. `localhost` для Telegram недоступен.
- Нет административной панели и аналитики.
- Нет автоматического возврата средств: статус `refunded` предусмотрен схемой, но операция возврата не реализована.
- Интеграционные тесты с реальными PostgreSQL, Redis и Telegram не входят в `npm test`.

## Автор

[zigih-1212](https://github.com/zigih-1212)
