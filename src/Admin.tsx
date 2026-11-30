import { useEffect, useRef, useState } from 'react';
import { api, date, money, tonAddress, units, type AdminData, type Withdrawal } from './api';
export function Admin({
  run,
  refresh,
}: {
  run: (fn: () => Promise<void>) => Promise<void>;
  refresh: () => Promise<void>;
}) {
  const [data, setData] = useState<AdminData | null>(null),
    [q, setQ] = useState(''),
    [offset, setOffset] = useState(0);
  const [target, setTarget] = useState(''),
    [delta, setDelta] = useState(''),
    [reason, setReason] = useState('');
  const [request, setRequest] = useState<Withdrawal | null>(null),
    [note, setNote] = useState(''),
    [currency, setCurrency] = useState('TON'),
    [payout, setPayout] = useState(''),
    [hash, setHash] = useState('');
  const [minimum, setMinimum] = useState('0'),
    [maximum, setMaximum] = useState('1000'),
    [referralNew, setReferralNew] = useState('1'),
    [referralInviter, setReferralInviter] = useState('0.5'),
    [roundNotifications, setRoundNotifications] = useState(true);
  const adjustmentKey = useRef<string | null>(null);
  const [adjustmentFeedback, setAdjustmentFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const adjustmentRef = useRef<HTMLElement>(null);
  useEffect(() => {
    adjustmentRef.current?.scrollIntoView({ block: 'start' });
  }, [target]);
  const [task, setTask] = useState({
    id: '',
    title: '',
    url: '',
    chatId: '',
    reward: '0.1',
    active: true,
  });
  const [taskFeedback, setTaskFeedback] = useState('');
  const load = async (page = offset, search = q) => {
    const next = await api<AdminData>(
      `/admin/overview?q=${encodeURIComponent(search)}&offset=${page}`,
    );
    setData(next);
    setMinimum(String(next.settings.minBalanceUnits / 100));
    setMaximum(String(next.settings.maxParticipants));
    setReferralNew(String(next.settings.referralNewUnits / 100));
    setReferralInviter(String(next.settings.referralInviterUnits / 100));
    setRoundNotifications(!!next.settings.roundNotificationsEnabled);
  };
  useEffect(() => {
    void run(load);
  }, [offset]);
  async function review(action: string) {
    if (!request) return;
    if (
      !window.confirm(
        action === 'paid'
          ? 'Подтверждаете, что вручную перевели средства? Это ручная отметка, не автоматическая проверка блокчейна.'
          : 'Подтвердить действие по заявке?',
      )
    )
      return;
    await api(`/admin/withdrawals/${request.id}`, {
      action,
      note,
      ...(action === 'paid' ? { currency, payoutAmount: payout, transactionHash: hash } : {}),
    });
    setRequest(null);
    await load();
    await refresh();
  }
  return (
    <div className="stack">
      <section className="card stack">
        <h1>Управление</h1>
        <p className="muted">Все операции проверяются сервером и записываются в аудит.</p>
        <div className="metrics">
          <div>
            <small>Пользователей</small>
            <strong>{data?.totalUsers ?? '—'}</strong>
          </div>
          <div>
            <small>Доступные GLC</small>
            <strong>{data ? money(data.totalBalance) : '—'} GLC</strong>
          </div>
        </div>
        <p className="muted">Сообщений в очереди: {data?.pendingMessages ?? '—'}</p>
      </section>
      <section className="card stack">
        <h2>Заявки на вывод</h2>
        <p className="muted">
          Одобрение не выполняет перевод. Средства отправляются вручную из вашего кошелька. После
          перевода отдельно внесите реквизиты фактической выплаты.
        </p>
        {!data?.withdrawals.length && <p>Заявок пока нет.</p>}
        {data?.withdrawals.map((w) => (
          <div className="inset stack" key={w.id}>
            <div className="row">
              <strong>{money(w.amount_units / 100)} GLC</strong>
              <span>
                {
                  {
                    pending: 'На рассмотрении',
                    approved: 'Ожидает выплаты',
                    rejected: 'Отклонена',
                    paid: 'Отмечена выплата',
                  }[w.status]
                }
              </span>
            </div>
            <span>Пользователь {w.user_id}</span>
            <span className="mono wrap">{tonAddress(w.wallet)}</span>
            {w.note && <p>{w.note}</p>}
            {['pending', 'approved'].includes(w.status) && (
              <button
                className="secondary"
                onClick={() => {
                  setRequest(w);
                  setNote('');
                  setHash('');
                  setPayout('');
                }}
              >
                Рассмотреть
              </button>
            )}
          </div>
        ))}
      </section>
      {request && (
        <section className="card stack">
          <h2>Рассмотрение заявки</h2>
          <p>{request.id}</p>
          <p>
            {money(request.amount_units / 100)} GLC · {request.status}
          </p>
          <label>
            Комментарий
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="actions">
            {request.status === 'pending' && (
              <button onClick={() => void run(() => review('approve'))}>Одобрить</button>
            )}
            <button className="danger" onClick={() => void run(() => review('reject'))}>
              Отклонить и вернуть резерв
            </button>
          </div>
          {request.status === 'approved' && (
            <>
              <label>
                Валюта фактической выплаты
                <input
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                />
              </label>
              <label>
                Сумма фактической выплаты
                <input
                  inputMode="decimal"
                  value={payout}
                  onChange={(e) => setPayout(e.target.value)}
                />
              </label>
              <label>
                Hash транзакции ручного перевода
                <input value={hash} onChange={(e) => setHash(e.target.value)} />
              </label>
              <button onClick={() => void run(() => review('paid'))}>
                Средства отправлены — отметить выплату
              </button>
            </>
          )}
          <button className="secondary" onClick={() => setRequest(null)}>
            Закрыть
          </button>
        </section>
      )}
      <section className="card stack">
        <h2>Пользователи</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setOffset(0);
            void run(() => load(0, q));
          }}
          className="actions"
        >
          <input
            aria-label="Поиск пользователей"
            placeholder="Telegram ID или username"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="secondary">Найти</button>
        </form>
        {data?.users.map((u) => (
          <div className="list-row" key={u.id}>
            <div className="admin-user-details">
              <strong>{u.firstName}</strong>
              <small>
                {u.username ? `@${u.username}` : u.id} · {u.id}
              </small>
              {u.wallet ? (
                <a
                  className="admin-wallet-link mono"
                  href={`https://tonviewer.com/${encodeURIComponent(tonAddress(u.wallet))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Открыть ${tonAddress(u.wallet)} в TON Viewer`}
                >
                  <span className="wallet-status-dot" aria-hidden="true" />
                  {tonAddress(u.wallet)}
                </a>
              ) : (
                <small className="admin-wallet-empty">Кошелёк не подключён</small>
              )}
            </div>
            <button
              className="secondary admin-user-balance"
              onClick={() => {
                setTarget(u.id);
                setDelta('');
                setReason('');
                adjustmentKey.current = null;
                setAdjustmentFeedback(null);
              }}
            >
              <span>{money(u.balance)} GLC</span>
              <small>Luck Level: {money(u.luckLevel)}</small>
            </button>
          </div>
        ))}
        <div className="actions">
          <button
            className="secondary"
            disabled={offset === 0}
            onClick={() => setOffset((v) => Math.max(0, v - 25))}
          >
            Назад
          </button>
          <button
            className="secondary"
            disabled={(data?.users.length ?? 0) < 25}
            onClick={() => setOffset((v) => v + 25)}
          >
            Далее
          </button>
        </div>
      </section>
      {target && (
        <section
          className="card stack"
          ref={adjustmentRef}
          style={{
            scrollMarginTop: 'calc(20px + var(--app-safe-top, 0px) + var(--app-content-top, 0px))',
          }}
        >
          <h2>Корректировка: {target}</h2>
          <label>
            Изменение GLC (+/-)
            <input
              inputMode="decimal"
              value={delta}
              onChange={(e) => {
                setDelta(e.target.value);
                adjustmentKey.current = null;
              }}
            />
          </label>
          <label>
            Причина (не менее 10 символов)
            <input
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                adjustmentKey.current = null;
              }}
            />
          </label>
          <button
            onClick={() =>
              void run(async () => {
                setAdjustmentFeedback(null);
                try {
                  adjustmentKey.current ??= crypto.randomUUID();
                  const result = await api<{ balance: number }>(`/admin/users/${target}/adjust`, {
                    deltaUnits: units(delta),
                    reason,
                    requestId: adjustmentKey.current,
                  });
                  setDelta('');
                  setReason('');
                  setAdjustmentFeedback({
                    error: false,
                    text: `Операция записана. Баланс пользователя: ${money(result.balance)} GLC.`,
                  });
                  adjustmentKey.current = null;
                  await load();
                  await refresh();
                } catch (error) {
                  setAdjustmentFeedback({
                    error: true,
                    text: error instanceof Error ? error.message : 'Начисление не выполнено',
                  });
                }
              })
            }
          >
            Записать операцию
          </button>
          {adjustmentFeedback && (
            <p
              role={adjustmentFeedback.error ? 'alert' : 'status'}
              className={adjustmentFeedback.error ? 'error' : 'success'}
            >
              {adjustmentFeedback.text}
            </p>
          )}
          <button className="secondary" onClick={() => setTarget('')}>
            Отмена
          </button>
        </section>
      )}
      <section className="card stack">
        <h2>Управление заданиями</h2>
        <p className="muted">Для проверки подписки добавьте бота администратором в сообщество.</p>
        {data?.tasks.map((item) => (
          <div className="list-row" key={item.id}>
            <div>
              <strong>{item.title}</strong>
              <small>
                {money(item.rewardUnits / 100)} GLC · {item.active ? 'Активно' : 'Скрыто'}
              </small>
            </div>
            <button
              className="secondary"
              onClick={() => {
                setTask({
                  id: item.id,
                  title: item.title,
                  url: item.url,
                  chatId: item.chatId,
                  reward: String(item.rewardUnits / 100),
                  active: !!item.active,
                });
                setTaskFeedback('');
              }}
            >
              Изменить
            </button>
          </div>
        ))}
        <label>
          ID задания
          <input
            value={task.id}
            onChange={(event) => setTask({ ...task, id: event.target.value })}
            placeholder="join-club"
          />
        </label>
        <label>
          Название задания
          <input
            value={task.title}
            onChange={(event) => setTask({ ...task, title: event.target.value })}
          />
        </label>
        <label>
          Ссылка на сообщество
          <input
            value={task.url}
            onChange={(event) => setTask({ ...task, url: event.target.value })}
            placeholder="https://t.me/your_channel"
          />
        </label>
        <label>
          ID или @username сообщества
          <input
            value={task.chatId}
            onChange={(event) => setTask({ ...task, chatId: event.target.value })}
            placeholder="@your_channel или -100…"
          />
        </label>
        <label>
          Награда, GLC
          <input
            inputMode="decimal"
            value={task.reward}
            onChange={(event) => setTask({ ...task, reward: event.target.value })}
          />
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={task.active}
            onChange={(event) => setTask({ ...task, active: event.target.checked })}
          />
          Показывать задание
        </label>
        <button
          onClick={() =>
            void run(async () => {
              setTaskFeedback('');
              try {
                await api('/admin/tasks', {
                  id: task.id.trim(),
                  title: task.title,
                  url: task.url.trim(),
                  chatId: task.chatId.trim(),
                  rewardUnits: units(task.reward),
                  active: task.active,
                });
                await load();
                await refresh();
                setTaskFeedback('Задание сохранено.');
              } catch (error) {
                setTaskFeedback(error instanceof Error ? error.message : 'Не удалось сохранить');
              }
            })
          }
        >
          Сохранить задание
        </button>
        <button
          className="secondary"
          onClick={() => {
            setTask({ id: '', title: '', url: '', chatId: '', reward: '0.1', active: true });
            setTaskFeedback('');
          }}
        >
          Новое задание
        </button>
        {taskFeedback && <p role="status">{taskFeedback}</p>}
      </section>
      <section className="card stack">
        <h2>Настройки следующих раундов</h2>
        <p className="muted">
          Текущий раунд сохраняет настройки на момент создания. Расписание: 06–14 и 15–23 МСК.
        </p>
        <label>
          Минимальный доступный баланс, GLC
          <input value={minimum} onChange={(e) => setMinimum(e.target.value)} />
        </label>
        <label>
          Лимит участников (1–1000)
          <input value={maximum} onChange={(e) => setMaximum(e.target.value)} />
        </label>
        <h3>Реферальная программа</h3>
        <p className="muted">
          Настройки применяются только к новым регистрациям по реферальной ссылке.
        </p>
        <label>
          Бонус новому участнику, GLC
          <input
            inputMode="decimal"
            value={referralNew}
            onChange={(e) => setReferralNew(e.target.value)}
          />
        </label>
        <label>
          Бонус пригласившему, GLC
          <input
            inputMode="decimal"
            value={referralInviter}
            onChange={(e) => setReferralInviter(e.target.value)}
          />
        </label>
        <h3>Уведомления</h3>
        <label className="check-row">
          <input
            type="checkbox"
            checked={roundNotifications}
            onChange={(event) => setRoundNotifications(event.target.checked)}
          />
          Отправлять всем пользователям уведомления о начале раунда
        </label>
        <button
          onClick={() =>
            void run(async () => {
              await api('/admin/settings', {
                minBalanceUnits: units(minimum),
                maxParticipants: Number(maximum),
                referralNewUnits: units(referralNew),
                referralInviterUnits: units(referralInviter),
                roundNotificationsEnabled: roundNotifications,
              });
              await load();
            })
          }
        >
          Сохранить
        </button>
      </section>
      <section className="card stack">
        <h2>Раунды</h2>
        {data?.rounds.map((r) => (
          <div className="inset" key={r.id}>
            <strong>{r.id}</strong>
            <p>
              {r.status} · участников {r.participants} · победителей {r.winners}
            </p>
          </div>
        ))}
      </section>
      <section className="card stack">
        <h2>Журнал действий</h2>
        {data?.audit.map((a) => (
          <details key={a.id}>
            <summary>
              {date(a.created_at)} · {a.action}
            </summary>
            <p>Инициатор: {a.actor}</p>
            <p className="mono wrap">{a.detail}</p>
          </details>
        ))}
      </section>
    </div>
  );
}
