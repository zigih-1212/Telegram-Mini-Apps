export interface LearningOrder {
  id: string;
  status: string;
  input: {
    skill: string;
    level: string;
    goal: string;
    deadlineDays: number;
    hoursPerWeek: number;
  };
  createdAt: string;
  result?: {
    skill: string;
    goal: string;
    weeks: number;
    milestones: Array<{ week: number; title: string; outcome: string; hours: number; tasks: string[] }>;
  } | null;
  failureReason?: string | null;
  payment?: { status: "invoice_created"; url: string } | { status: "unavailable"; message: string } | { status: "already_processed" };
}

export type CreateOrderInput = LearningOrder["input"];

const DEFAULT_API_URL = "http://localhost:3000/api";

// `VITE_API_URL` встраивается на этапе сборки. Чистим значение: обрезаем
// пробелы (классическая ловушка `set VAR=... &&`, когда пробел попадает в
// значение), убираем хвостовые слэши и подставляем дефолт на пустоту —
// иначе запрос уходит в `/api /orders` и Worker отвечает 404.
function sanitizeApiUrl(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return DEFAULT_API_URL;
  return trimmed.replace(/\/+$/u, "");
}

export const apiUrl = sanitizeApiUrl(import.meta.env.VITE_API_URL);

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  const initData = window.Telegram?.WebApp?.initData;
  if (initData) headers.set("X-Telegram-Init-Data", initData);
  const response = await fetch(`${apiUrl}${path}`, { ...init, headers });
  if (!response.ok) {
    let detail = response.status === 401
      ? "Открой приложение из Telegram, чтобы подтвердить профиль."
      : "Не удалось выполнить запрос. Попробуй ещё раз.";
    try {
      const body = await response.json() as { message?: string };
      if (typeof body.message === "string") detail = body.message;
    } catch {
      // Keep the safe, user-facing fallback when the server did not return JSON.
    }
    throw new Error(detail);
  }
  return response.json() as Promise<T>;
}

export const api = {
  orders: () => request<LearningOrder[]>("/orders"),
  createOrder: (input: CreateOrderInput, idempotencyKey: string) => request<LearningOrder & { payment: NonNullable<LearningOrder["payment"]> }>("/orders", {
    method: "POST",
    headers: { "X-Idempotency-Key": idempotencyKey },
    body: JSON.stringify(input),
  }),
};
