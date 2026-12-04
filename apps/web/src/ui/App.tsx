import { FormEvent, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, CreateOrderInput } from "../api/client";
import {
  DEFAULT_DEADLINE_DAYS,
  DEFAULT_HOURS_PER_WEEK,
  DEFAULT_ORDER_LEVEL,
  GOAL_MAX_LENGTH,
  GOAL_MIN_LENGTH,
  SKILL_CATALOG,
  SKILL_MAX_LENGTH,
  SKILL_MIN_LENGTH,
  normalizeOrderInput,
} from "@skillforge/domain";

const statusLabels: Record<string, string> = {
  pending_payment: "Ожидает оплаты", queued: "В очереди", processing: "Собираем маршрут",
  completed: "Готово", failed: "Нужен повтор", refunded: "Возвращено",
};

export function App() {
  const [activeTab, setActiveTab] = useState<"new" | "orders">("new");
  const [deadlineDays, setDeadlineDays] = useState(DEFAULT_DEADLINE_DAYS);
  const [formError, setFormError] = useState<string | null>(null);
  const idempotency = useRef<{ signature: string; key: string } | undefined>(undefined);
  const queryClient = useQueryClient();
  const orders = useQuery({
    queryKey: ["orders"],
    queryFn: api.orders,
    refetchInterval: (query) => query.state.data?.some((order) => order.status === "queued" || order.status === "processing")
      ? 3_000
      : false,
  });
  const createOrder = useMutation({
    mutationFn: (input: CreateOrderInput) => {
      const signature = JSON.stringify(input);
      if (idempotency.current?.signature !== signature) {
        idempotency.current = { signature, key: crypto.randomUUID() };
      }
      return api.createOrder(input, idempotency.current.key);
    },
    onSuccess: (order) => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      if (order.payment.status === "invoice_created") {
        const webApp = window.Telegram?.WebApp;
        if (webApp?.openInvoice) {
          webApp.openInvoice(order.payment.url, (status) => {
            if (status === "paid") {
              idempotency.current = undefined;
              void queryClient.invalidateQueries({ queryKey: ["orders"] });
            }
          });
        } else {
          window.location.assign(order.payment.url);
        }
      } else {
        idempotency.current = undefined;
      }
      setActiveTab("orders");
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const candidate = {
      skill: String(data.get("skill") ?? "").trim(),
      level: String(data.get("level") ?? "").trim(),
      goal: String(data.get("goal") ?? "").trim(),
      deadlineDays: Number(data.get("deadlineDays")),
      hoursPerWeek: Number(data.get("hoursPerWeek")),
    };
    // Та же общая модель валидации, что на сервере (packages/domain).
    const result = normalizeOrderInput(candidate);
    if (!result.ok) {
      setFormError(result.errors.join(" "));
      return;
    }
    setFormError(null);
    const input: CreateOrderInput = result.value;
    createOrder.mutate(input);
  }

  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="#home" aria-label="SkillForge — главная"><span className="brand-mark">S</span>skillforge</a>
        <div className="profile"><span className="profile-dot" /> Личный кабинет</div>
      </header>

      <section className="hero" id="home">
        <div className="hero-copy">
          <span className="eyebrow"><span className="spark">✳</span> УЧЁБА С ПОНЯТНЫМ РЕЗУЛЬТАТОМ</span>
          <h1>Большая цель.<br /><em>Ясный маршрут.</em></h1>
          <p>Расскажи, чему хочешь научиться. Мы разложим путь на небольшие шаги, которые реально вписать в твою жизнь.</p>
          <div className="hero-meta"><span className="avatars"><i>А</i><i>М</i><i>К</i></span><span>Маршрут, который подстраивается под тебя</span></div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-one" /><div className="orbit orbit-two" />
          <div className="orbit-core"><span>✳</span></div>
          <span className="orbit-label label-top">твоя цель</span><span className="orbit-label label-bottom">следующий шаг →</span>
          <div className="art-note"><span className="note-check">✓</span><div><strong>Маленький шаг</strong><small>большой прогресс</small></div></div>
        </div>
      </section>

      <nav className="tabs" aria-label="Разделы">
        <button className={activeTab === "new" ? "tab active" : "tab"} onClick={() => setActiveTab("new")}>Новый маршрут <span className="tab-count">01</span></button>
        <button className={activeTab === "orders" ? "tab active" : "tab"} onClick={() => setActiveTab("orders")}>Мои маршруты <span className="tab-count">{orders.data?.length ?? "—"}</span></button>
      </nav>

      {activeTab === "new" ? (
        <section className="workspace">
          <div className="section-heading"><div><span className="eyebrow muted">НАСТРОЙКА МАРШРУТА</span><h2>С чего начнём?</h2></div><span className="step-pill">ШАГ 1 <b>—</b> 2</span></div>
          <form className="form-card" onSubmit={submit} onInput={() => { createOrder.reset(); setFormError(null); }}>
            <div className="form-intro"><div className="form-number">01</div><div><h3>Расскажи о своей цели</h3><p>Чем точнее вводные, тем полезнее будет план.</p></div></div>
            <div className="form-grid">
              <label className="field full"><span>Какой навык хочешь освоить?</span>
                <input name="skill" list="skill-catalog" autoComplete="off" placeholder="Начни вводить профессию или навык — есть подсказки" minLength={SKILL_MIN_LENGTH} maxLength={SKILL_MAX_LENGTH} required />
                <small className="field-hint">Выбери профессию из подсказок или введи свою ({SKILL_MIN_LENGTH}–{SKILL_MAX_LENGTH} символов, осмысленное название).</small>
                <datalist id="skill-catalog">{SKILL_CATALOG.map((item) => <option key={item} value={item} />)}</datalist>
              </label>
              <label className="field"><span>Твой текущий уровень</span><select name="level" defaultValue={DEFAULT_ORDER_LEVEL}><option value="beginner">Начинаю с нуля (рекомендуем)</option><option value="intermediate">Уже есть база</option><option value="advanced">Хочу углубиться</option></select></label>
              <label className="field"><span>Сколько времени в неделю?</span><select name="hoursPerWeek" defaultValue={String(DEFAULT_HOURS_PER_WEEK)}><option value="2">2 часа</option><option value="5">5 часов (рекомендуем)</option><option value="8">8 часов</option><option value="12">12 часов</option></select></label>
              <label className="field full"><span>Какой результат будет для тебя успехом?</span><textarea name="goal" placeholder="Например, собрать портфолио из трёх кейсов и найти первую работу" minLength={GOAL_MIN_LENGTH} maxLength={GOAL_MAX_LENGTH} required rows={3} /><small className="field-hint">Конкретный результат минимум из двух слов ({GOAL_MIN_LENGTH}–{GOAL_MAX_LENGTH} символов).</small></label>
              <label className="field full"><span>Желаемый срок</span><div className="range-row"><input aria-label="Срок в днях" name="deadlineDays" type="range" min="7" max="90" value={deadlineDays} onChange={(event) => setDeadlineDays(Number(event.currentTarget.value))} /><output>{deadlineDays} дней</output></div></label>
            </div>
            {formError && <p className="form-error" role="alert">{formError}</p>}
            {createOrder.isError && <p className="form-error" role="alert">{createOrder.error.message}</p>}
            {createOrder.isSuccess && <p className="form-success" role="status">{createOrder.data.payment.status === "invoice_created" ? "Заказ создан. Подтверди оплату в Telegram Stars — маршрут появится после подтверждения." : createOrder.data.payment.status === "unavailable" ? createOrder.data.payment.message : "Этот ключ запроса уже связан с обработанным заказом."}</p>}
            <div className="form-footer"><span className="privacy-note">⌁ Твои ответы останутся только в твоём профиле</span><button className="primary-button" disabled={createOrder.isPending}>{createOrder.isPending ? "Создаём…" : "Собрать маршрут"}<span aria-hidden="true">↗</span></button></div>
          </form>
          <aside className="side-note"><span className="note-star">✦</span><p>Не нужно планировать идеальную жизнь. Достаточно выбрать <strong>следующий шаг.</strong></p><span className="side-caption">ПЛАН ПОДСТРОИТСЯ ПОД ТВОЙ РИТМ</span></aside>
        </section>
      ) : (
        <section className="orders-section">
          <div className="section-heading"><div><span className="eyebrow muted">ТВОЙ ПРОГРЕСС</span><h2>Мои маршруты</h2></div></div>
          {orders.isPending && <p className="state-card">Загружаем твои маршруты…</p>}
          {orders.isError && <div className="state-card error-card"><p>{orders.error.message}</p><button className="text-button" onClick={() => void orders.refetch()}>Попробовать снова</button></div>}
          {orders.isSuccess && orders.data.length === 0 && <div className="state-card empty-card"><span>✳</span><h3>Здесь пока тихо</h3><p>Создай первый маршрут — он появится здесь.</p><button className="text-button" onClick={() => setActiveTab("new")}>Создать маршрут →</button></div>}
          {orders.data && orders.data.length > 0 && <div className="order-list">{orders.data.map((order) => <article className="order-row" key={order.id}><div className="order-icon">✳</div><div className="order-copy"><h3>{order.input.skill}</h3><p>{order.input.goal}</p><small>{order.input.deadlineDays} дней · {order.input.hoursPerWeek} ч/нед</small>{order.result && <details className="plan-result"><summary>Открыть учебный маршрут · {order.result.weeks} нед.</summary><ol>{order.result.milestones.map((milestone) => <li key={milestone.week}><b>Неделя {milestone.week}: {milestone.title}</b><span>{milestone.outcome} · {milestone.hours} ч</span><ul>{milestone.tasks.map((task) => <li key={task}>{task}</li>)}</ul></li>)}</ol></details>}{order.failureReason && <p className="form-error">Не удалось собрать маршрут: {order.failureReason}</p>}</div><span className={`status status-${order.status}`}>{statusLabels[order.status] ?? order.status}</span></article>)}</div>}
        </section>
      )}

      <footer className="footer"><span>skillforge <b>·</b> твой рост — твой ритм</span><span>Сделано для ясных целей</span></footer>
    </main>
  );
}
