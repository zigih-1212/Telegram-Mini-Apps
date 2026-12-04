// Единая модель ввода заказа: каталог навыков, рекомендованные значения и
// валидация. Используется одинаково в Cloudflare Worker, NestJS и Mini App,
// чтобы сервер и интерфейс принимали одни и те же данные.

export const ORDER_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export type OrderLevel = (typeof ORDER_LEVELS)[number];

export const SKILL_MIN_LENGTH = 2;
export const SKILL_MAX_LENGTH = 48;
export const GOAL_MIN_LENGTH = 8;
export const GOAL_MAX_LENGTH = 180;
export const DEADLINE_DAYS_MIN = 7;
export const DEADLINE_DAYS_MAX = 90;
export const HOURS_PER_WEEK_MIN = 1;
export const HOURS_PER_WEEK_MAX = 12;

/** Рекомендованные значения, предлагаемые интерфейсом по умолчанию. */
export const DEFAULT_ORDER_LEVEL: OrderLevel = "beginner";
export const DEFAULT_HOURS_PER_WEEK = 5;
export const DEFAULT_DEADLINE_DAYS = 30;

/**
 * Каталог профессий и навыков для подсказок. Это НЕ закрытый перечень:
 * любое осмысленное название длиной 2–48 символов допустимо, каталог лишь
 * помогает выбрать. Порядок — от частых к менее частым.
 */
export const SKILL_CATALOG: readonly string[] = [
  "Продуктовый аналитик",
  "Бизнес-аналитик",
  "Аналитик данных",
  "Data Analyst",
  "Frontend-разработчик",
  "Backend-разработчик",
  "Full-stack разработчик",
  "Мобильный разработчик",
  "QA-инженер",
  "Тестировщик",
  "DevOps-инженер",
  "Системный администратор",
  "Инженер информационной безопасности",
  "UX/UI-дизайнер",
  "Графический дизайнер",
  "Product Manager",
  "Менеджер проектов",
  "Менеджер по продажам",
  "Маркетолог",
  "SMM-менеджер",
  "Копирайтер",
  "Редактор",
  "Технический писатель",
  "HR-менеджер",
  "Рекрутер",
  "Бухгалтер",
  "Финансовый аналитик",
  "Юрист",
  "Учитель",
  "Репетитор",
  "Психолог",
  "Врач",
  "Архитектор",
  "Инженер",
  "SQL",
  "Python",
  "JavaScript",
  "TypeScript",
  "Figma",
  "Английский язык",
];

/** Названия из каталога + свободный ввод по правилам; подсказки для ввода. */
export function skillSuggestions(query: string, limit = 8): string[] {
  const needle = normalizeText(query).toLowerCase();
  if (!needle) return SKILL_CATALOG.slice(0, limit);
  return SKILL_CATALOG
    .filter((item) => item.toLowerCase().includes(needle))
    .slice(0, limit);
}

export function isKnownSkill(skill: string): boolean {
  const needle = normalizeText(skill).toLowerCase();
  return SKILL_CATALOG.some((item) => item.toLowerCase() === needle);
}

export interface OrderInput {
  skill: string;
  level: OrderLevel;
  goal: string;
  deadlineDays: number;
  hoursPerWeek: number;
}

export type OrderInputResult =
  | { ok: true; value: OrderInput }
  | { ok: false; errors: string[] };

// Убираем управляющие символы, zero-width и переносы; схлопываем пробелы.
// eslint-disable-next-line no-control-regex
const CONTROL_OR_ZERO_WIDTH = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/gu;
const LETTER = /\p{L}/u;

// Минимальный стоп-лист очевидного мусора/оскорблений. Не заменяет модерацию,
// а отсекает случайный мусор вроде «говно» вместо профессии или цели.
const BLOCKED_FRAGMENTS = [
  "говно",
  "дерьмо",
  "хуй",
  "пизд",
  "ебан",
  "ебат",
  "ебл",
  "бля",
  "сука",
  "мудак",
  "мусор",
  "fuck",
  "shit",
  "crap",
  "dick",
  "asshole",
  "idiot",
  "stupid",
  "trash",
];

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(CONTROL_OR_ZERO_WIDTH, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function countLetters(value: string): number {
  let count = 0;
  for (const char of value) if (LETTER.test(char)) count += 1;
  return count;
}

function words(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^\p{L}\p{N}+#]+/u)
    .filter((token) => token.length >= 2);
}

function isBlocked(value: string): boolean {
  const haystack = value.toLowerCase();
  return BLOCKED_FRAGMENTS.some((fragment) => haystack.includes(fragment));
}

// Один символ повторён 3+ раза подряд или одно слово повторённое целиком.
function isSpamRepetition(value: string): boolean {
  const compact = value.replace(/\s+/gu, "");
  if (/(.)\1{3,}/u.test(compact)) return true;
  const tokens = words(value);
  if (tokens.length >= 2 && new Set(tokens).size === 1) return true;
  // Один фрагмент, повторённый целиком: «нононо», «abcabc», «тест тест».
  if (tokens.length === 1 && /^(.+)\1+$/u.test(tokens[0] ?? "")) return true;
  return false;
}

export function normalizeSkill(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = normalizeText(value);
  if (normalized.length < SKILL_MIN_LENGTH || normalized.length > SKILL_MAX_LENGTH) return null;
  if (countLetters(normalized) < 2) return null;
  if (isBlocked(normalized)) return null;
  if (isSpamRepetition(normalized)) return null;
  return normalized;
}

export function normalizeGoal(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = normalizeText(value);
  if (normalized.length < GOAL_MIN_LENGTH || normalized.length > GOAL_MAX_LENGTH) return null;
  if (countLetters(normalized) < 5) return null;
  // Осмысленная цель — минимум два значимых слова, а не одно слово или набор букв.
  if (words(normalized).length < 2) return null;
  if (isBlocked(normalized)) return null;
  if (isSpamRepetition(normalized)) return null;
  return normalized;
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function normalizeLevel(value: unknown): OrderLevel | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return (ORDER_LEVELS as readonly string[]).includes(normalized) ? (normalized as OrderLevel) : null;
}

/**
 * Полная нормализация и проверка тела заказа. Возвращает trimmed-значения,
 * которые дальше хешируются, сохраняются и передаются в buildLearningPlan.
 */
export function normalizeOrderInput(value: unknown): OrderInputResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, errors: ["Тело запроса должно быть объектом"] };
  }
  const input = value as Record<string, unknown>;
  const errors: string[] = [];

  const skill = normalizeSkill(input.skill);
  if (skill === null) {
    errors.push(
      `Поле skill: укажите профессию или навык (${SKILL_MIN_LENGTH}–${SKILL_MAX_LENGTH} символов, осмысленный текст)`,
    );
  }

  const level = normalizeLevel(input.level ?? DEFAULT_ORDER_LEVEL);
  if (level === null) {
    errors.push(`Поле level: допустимо ${ORDER_LEVELS.join(", ")}`);
  }

  const goal = normalizeGoal(input.goal);
  if (goal === null) {
    errors.push(
      `Поле goal: опишите конкретный результат (${GOAL_MIN_LENGTH}–${GOAL_MAX_LENGTH} символов, минимум два слова, без мусора)`,
    );
  }

  // deadlineDays/hoursPerWeek обязательны и строги; рекомендованные значения
  // подставляет интерфейс, но сервер не принимает «любой мусор».
  const deadlineDays = input.deadlineDays === undefined || input.deadlineDays === null
    ? DEFAULT_DEADLINE_DAYS
    : input.deadlineDays;
  if (!isIntegerInRange(deadlineDays, DEADLINE_DAYS_MIN, DEADLINE_DAYS_MAX)) {
    errors.push(`Поле deadlineDays: целое число от ${DEADLINE_DAYS_MIN} до ${DEADLINE_DAYS_MAX}`);
  }

  const hoursPerWeek = input.hoursPerWeek === undefined || input.hoursPerWeek === null
    ? DEFAULT_HOURS_PER_WEEK
    : input.hoursPerWeek;
  if (!isIntegerInRange(hoursPerWeek, HOURS_PER_WEEK_MIN, HOURS_PER_WEEK_MAX)) {
    errors.push(`Поле hoursPerWeek: целое число от ${HOURS_PER_WEEK_MIN} до ${HOURS_PER_WEEK_MAX}`);
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      skill: skill as string,
      level: level as OrderLevel,
      goal: goal as string,
      deadlineDays: deadlineDays as number,
      hoursPerWeek: hoursPerWeek as number,
    },
  };
}
