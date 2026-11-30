# SkillForge — версия для Cloudflare

Вторая реализация того же сценария: Telegram Mini App для заказа персонального учебного маршрута с оплатой в Telegram Stars. В этой версии backend работает на Cloudflare Workers, данные хранятся в D1, фоновые задачи идут через Cloudflare Queues, а Mini App собирается в статику и размещается на Cloudflare Pages.

Основная версия на NestJS, PostgreSQL и Redis/BullMQ находится в ветке `main`. Пользовательский сценарий у версий общий, отличаются инфраструктура и слой хранения.

## Демо

- Mini App запускается из бота [@demo_work_telegram_bot](https://t.me/demo_work_telegram_bot) по кнопке «SkillForge».
- Worker: `https://skillforge-cf.dvybornyh332.workers.dev`
- Проверка состояния: `https://skillforge-cf.dvybornyh332.workers.dev/api/health`
- Frontend: `https://skillforge-demo.pages.dev` (открывать внутри Telegram, прямой переход без `initData` не авторизует пользователя).

## Что совпадает с основной версией

- Проверка подписи Telegram `initData` на каждом запросе к заказам.
- Создание заказа с идемпотентностью по `X-Idempotency-Key`.
- Счёт Telegram Stars на 100 XTR через `createInvoiceLink`.
- Проверка `pre_checkout_query` и `successful_payment` в webhook.
- Фиксация оплаты, запись события в outbox и постановка задачи в очередь.
- Генерация учебного плана в фоновом обработчике.
- История заказов и отображение результата в Mini App.

## Отличия

| Слой | main | cf |
| --- | --- | --- |
| HTTP | NestJS 11 | Worker с ручным роутингом на `fetch` |
| База | PostgreSQL | D1 (SQLite) |
| Очередь | BullMQ + Redis | Cloudflare Queues |
| Outbox relay | отдельный процесс | Cron Trigger раз в минуту |
| Frontend | Vite | Vite + Cloudflare Pages |
| Секреты | `.env` | Wrangler secrets |

Бизнес-правила и генератор плана вынесены в `packages/domain` и используются обеими версиями без изменений.

## Требования

- Node.js 20+
- Аккаунт Cloudflare
- `wrangler` версии 4.x (устанавливается как dev-зависимость проекта)

## Локальный запуск

Установите зависимости:

```bash
npm install
```

Создайте `.dev.vars` в корне проекта. Этот файл не попадает в Git:

```dotenv
TELEGRAM_BOT_TOKEN=<токен демо-бота>
TELEGRAM_WEBHOOK_SECRET=<произвольная строка для проверки webhook>
WEB_ORIGIN=http://localhost:5173
DEV_AUTH_ENABLED=true
```

`DEV_AUTH_ENABLED=true` разрешает запросы без Telegram `initData` под служебным пользователем `dev-user-1`. В production этот флаг должен быть выключен. В `wrangler.toml` он уже выставлен в `false`.

Примените миграции к локальной D1:

```bash
npm run cf:migrate:local
```

Запустите Worker:

```bash
npm run cf:dev
```

API будет доступен на `http://localhost:8787`. Локальная D1 и эмуляция очереди работают внутри `.wrangler/`; состояние сохраняется между перезапусками, пока каталог не удалён.

Проверка health endpoint:

```bash
curl http://localhost:8787/api/health
```

Ожидаемый ответ:

```json
{ "ok": true, "database": "ready" }
```

Для frontend во втором терминале:

```bash
npm run dev:web
```

Vite поднимет Mini App на `http://localhost:5173`. Чтобы клиент обращался к локальному Worker, создайте `apps/web/.env.local`:

```dotenv
VITE_API_URL=http://localhost:8787/api
```

## Проверки

```bash
npm run cf:typecheck
npm run cf:test
```

Тесты Cloudflare-версии проверяют разбор и HMAC-подпись Telegram `initData`: валидную подпись, изменённые данные, истёкший `auth_date` и повторяющиеся параметры. Проверка живого webhook, D1 и очереди требует развёрнутого окружения и в локальном CI не выполняется.

## Развёртывание

### 1. Вход в Cloudflare

```bash
npx wrangler login
```

### 2. База D1

```bash
npx wrangler d1 create skillforge-db
```

Команда выведет `database_id`. Замените значение `YOUR_D1_DATABASE_ID` в `wrangler.toml` на этот идентификатор.

Примените схему к удалённой базе:

```bash
npm run cf:migrate:remote
```

Миграции лежат в `src/database/migrations/` и применяются штатным механизмом Wrangler. Отдельный самописный runner для D1 не используется.

### 3. Очередь

```bash
npx wrangler queues create skillforge-orders
```

Имя очереди уже указано в `wrangler.toml` как producer и consumer.

### 4. Секреты

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

Команды запросят значение в интерактивном режиме. Не передавайте секреты аргументом командной строки и не добавляйте их в `wrangler.toml`.

`TELEGRAM_WEBHOOK_SECRET` — произвольная строка, которую Telegram будет присылать в заголовке `X-Telegram-Bot-Api-Secret-Token`. Она должна совпадать со значением, указанным при установке webhook.

### 5. Frontend на Pages

Соберите Mini App, указав публичный адрес Worker:

```bash
set VITE_API_URL=https://skillforge-cf.<account>.workers.dev/api
npm run build --workspace @skillforge/web
```

В PowerShell используется `$env:VITE_API_URL = "..."`, в bash — `VITE_API_URL=... npm run build ...`.

Создайте проект Pages и загрузите сборку:

```bash
npx wrangler pages project create skillforge-pages --production-branch main
npx wrangler pages deploy apps/web/dist --project-name skillforge-pages
```

После первого деплоя проверьте фактический адрес проекта. Он должен совпадать с `WEB_ORIGIN` в `wrangler.toml`: Worker отдаёт CORS только для этого origin.

### 6. Backend

```bash
npx wrangler deploy
```

Wrangler выведет адрес Worker. Обновите `VITE_API_URL` при необходимости и пересоберите frontend, если адрес отличался от указанного ранее.

### 7. Telegram

Установите webhook:

```bash
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://skillforge-cf.<account>.workers.dev/api/telegram/webhook","secret_token":"<WEBHOOK_SECRET>"}'
```

Проверьте, что Telegram принял адрес:

```bash
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```

В BotFather откройте настройки бота и настройте кнопку Mini App: укажите HTTPS-адрес Pages и заголовок кнопки. Mini App запускается из бота, отдельный ввод URL внутри приложения не нужен.

Оплата Stars работает только через публичный HTTPS-webhook. Локальный `localhost` Telegram недоступен, поэтому реальный платёжный сценарий проверяется после деплоя.

## Переменные окружения

| Переменная | Где задаётся | Назначение |
| --- | --- | --- |
| `WEB_ORIGIN` | `wrangler.toml`, `.dev.vars` | Единственный разрешённый origin для CORS |
| `DEV_AUTH_ENABLED` | `wrangler.toml`, `.dev.vars` | Локальная авторизация без Telegram; в production выключено |
| `TELEGRAM_BOT_TOKEN` | Wrangler secret | Создание invoice и ответы Telegram |
| `TELEGRAM_WEBHOOK_SECRET` | Wrangler secret | Проверка заголовка webhook |

D1 и Queue подключаются через bindings `DB` и `QUEUE`, а не через строки подключения.

## Структура

```
src/
├── worker/
│   ├── index.ts          # роутинг, queue consumer, cron
│   ├── http.ts           # CORS, JSON-ответы, проверка initData
│   ├── orders.ts         # заказы, оплата, outbox, обработка плана
│   └── telegram.ts       # pre-checkout и successful_payment
├── telegram/
│   ├── validate-init-data.ts
│   └── validate-init-data.spec.ts
├── database/migrations/
│   └── 0001_initial.sql
└── types/
    ├── env.d.ts
    └── cloudflare.d.ts
```

## Ограничения

- D1 — это SQLite, а не PostgreSQL. Сложные запросы и advisory locks из основной версии заменены условными `UPDATE` и уникальными ограничениями.
- Очередь Cloudflare не гарантирует мгновенную доставку. При недоступности очереди outbox повторяет публикацию на следующем запуске cron.
- Схема `0001_initial.sql` рассчитана на новую базу. Автоматического переноса данных из PostgreSQL в D1 нет.
- Бесплатный тариф Cloudflare имеет суточные лимиты: Workers — 100 000 запросов, D1 — 5 млн прочитанных и 100 000 записанных строк, Queues — 10 000 операций. Для демонстрационного проекта этого достаточно; актуальные лимиты указаны в документации Cloudflare.
- Стоимость и доступность функций могут меняться. Перед публикацией проверьте тариф своего аккаунта.

## Документация

- [Wrangler](https://developers.cloudflare.com/workers/wrangler/)
- [D1](https://developers.cloudflare.com/d1/)
- [Queues](https://developers.cloudflare.com/queues/)
- [Pages](https://developers.cloudflare.com/pages/)
- [Telegram Mini Apps](https://core.telegram.org/bots/webapps)
- [Telegram Payments](https://core.telegram.org/bots/payments)
