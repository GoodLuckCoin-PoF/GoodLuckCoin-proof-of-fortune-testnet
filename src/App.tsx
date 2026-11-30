import { useCallback, useEffect, useRef, useState } from 'react';
import { Home, Trophy, Layers, Shield, RefreshCw, MoreHorizontal } from 'lucide-react';
import { Logo as Coins } from './Logo';
import {
  api,
  authenticate,
  date,
  money,
  luckPoints,
  tonAddress,
  units,
  ApiError,
  type State,
} from './api';
import { Wallet } from './Wallet';
import { Admin } from './Admin';
import { Preloader } from './Preloader';
import { requestFullscreen, useTelegramViewport } from './telegramViewport';
import { useButtonHaptics } from './haptics';
import { Blocks } from './Blocks';
import { Onboarding } from './Onboarding';
import { saveLanguage, t, type Language } from './i18n';
const statusNames = {
  pending: 'На рассмотрении',
  approved: 'Одобрена, ожидает ручной выплаты',
  rejected: 'Отклонена — резерв возвращён',
  paid: 'Выплата отмечена администратором',
};
const appTab = (path: string) => (path === '/blocks' ? '/history' : path);
export function App() {
  useTelegramViewport();
  useButtonHaptics();
  const [splashReady, setSplashReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSplashReady(true), 650);
    return () => clearTimeout(timer);
  }, []);
  const [state, setState] = useState<State | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [language, setLanguage] = useState<Language>('ru');
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialPage, setTutorialPage] = useState(0);
  const languageReady = useRef(false);
  const [joinFeedback, setJoinFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [topUpRequest, setTopUpRequest] = useState(0);
  const joinFeedbackRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    joinFeedbackRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [joinFeedback]);
  useEffect(() => {
    setJoinFeedback(null);
  }, [state?.round.id]);
  const [tab, setTab] = useState(appTab(window.location.pathname)),
    [amount, setAmount] = useState(''),
    [accepted, setAccepted] = useState(false);
  const lock = useRef(false),
    withdrawalKey = useRef<string | null>(null);
  const refreshSequence = useRef(0);
  useEffect(() => {
    setAccepted(false);
    withdrawalKey.current = null;
  }, [state?.withdrawalTerms, state?.wallet]);
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    const next = await api<State>('/state');
    if (sequence === refreshSequence.current) setState(next);
  }, []);
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка операции');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  const init = useCallback(async () => {
    window.Telegram?.WebApp?.ready?.();
    window.Telegram?.WebApp?.expand?.();
    requestFullscreen();
    await authenticate();
    await refresh();
  }, [refresh]);
  useEffect(() => {
    void run(init);
  }, [init, run]);
  const hasPendingDeposit = !!state?.invoices.some(
    (invoice) =>
      invoice.submitted &&
      !invoice.confirmed &&
      !invoice.cancelled &&
      invoice.expiresAt > Date.now(),
  );
  useEffect(() => {
    if (!state) return;
    const poll = () => {
      if (!document.hidden && !lock.current) void refresh().catch((e) => setError(e.message));
    };
    const timer = setInterval(poll, hasPendingDeposit ? 4000 : 15000);
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [!!state, hasPendingDeposit, refresh]);
  useEffect(() => {
    if (!state || languageReady.current) return;
    languageReady.current = true;
    setLanguage(state.user.language);
    saveLanguage(state.user.language);
  }, [state]);
  useEffect(() => {
    const pop = () => setTab(appTab(window.location.pathname));
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  function navigate(next: string) {
    window.history.pushState(null, '', next);
    setTab(next);
    window.scrollTo(0, 0);
  }
  if (!state || !splashReady)
    return <Preloader error={error} busy={busy} retry={() => void run(init)} />;
  const referral = `https://t.me/${state.botUsername}?start=${state.user.referralCode}`;
  const tr = (text: string) => t(language, text);
  const formatMoney = (value: number) => money(value, language);
  const formatBonus = (value: number) =>
    value.toLocaleString(language === 'ru' ? 'ru-RU' : 'en-US', {
      maximumFractionDigits: 2,
    });
  const formatDate = (value: string | number) => date(value, language);
  const formatLuck = (value: number) => luckPoints(value, language);
  const changeLanguage = async (next: Language) => {
    setLanguage(next);
    saveLanguage(next);
    setState((current) =>
      current ? { ...current, user: { ...current.user, language: next } } : current,
    );
    await api('/language', { language: next });
    await refresh();
  };
  const completeTutorial = () => {
    void run(async () => {
      if (!state.user.onboardingCompleted) await api('/onboarding', {});
      setTutorialOpen(false);
      setTutorialPage(0);
      await refresh();
    });
  };
  const round = state.round;
  const join = async () => {
    setJoinFeedback(null);
    if (!state.wallet) {
      setJoinFeedback({
        error: true,
        text:
          language === 'ru'
            ? 'Для участия сначала подключите TON-кошелёк.'
            : 'Connect a TON wallet before joining.',
      });
      if (tab !== '/') navigate('/');
      setTopUpRequest((value) => value + 1);
      return;
    }
    if (!state.paymentVerified) {
      setJoinFeedback({
        error: true,
        text:
          language === 'ru'
            ? 'Кошелёк подключён. Для участия пройдите верификацию (газ сети 0.1 GRAM).'
            : 'Your wallet is connected. Complete verification (0.1 GRAM network gas) to join.',
      });
      if (tab !== '/') navigate('/');
      setTopUpRequest((value) => value + 1);
      return;
    }
    if (round.active && state.user.balance < (round.minBalance ?? 0)) {
      setJoinFeedback({
        error: true,
        text:
          language === 'ru'
            ? `Для участия нужно минимум ${formatMoney(round.minBalance ?? 0)} GLC. Сейчас у вас ${formatMoney(state.user.balance)} GLC.`
            : `You need at least ${formatMoney(round.minBalance ?? 0)} GLC to join. Your balance is ${formatMoney(state.user.balance)} GLC.`,
      });
      return;
    }
    let registered = false;
    try {
      await api('/round/join', {});
      registered = true;
      setState((previous) =>
        previous ? { ...previous, round: { ...previous.round, participating: true } } : previous,
      );
      setJoinFeedback({
        error: false,
        text:
          language === 'ru'
            ? 'Вы зарегистрированы в раунде. Результат появится после его окончания.'
            : 'You are registered for the round. The result will appear after it ends.',
      });
      await refresh();
    } catch (error) {
      setJoinFeedback({
        error: !registered,
        text: registered
          ? language === 'ru'
            ? 'Участие зарегистрировано. Остальные данные обновятся при восстановлении связи.'
            : 'Your entry is registered. Other data will update when the connection returns.'
          : error instanceof ApiError && error.status === 401
            ? language === 'ru'
              ? 'Сессия истекла. Закройте приложение и откройте его снова из бота.'
              : 'Your session expired. Close the app and open it again from the bot.'
            : error instanceof Error
              ? error.message
              : language === 'ru'
                ? 'Не удалось зарегистрироваться. Попробуйте ещё раз.'
                : 'Could not register. Please try again.',
      });
    }
  };
  const luckPanel = (
    <div className="luck-panel">
      <div className="row">
        <div>
          <small className="luck-label">{tr('Уровень удачи')}</small>
          <strong className="luck-value">
            {formatLuck(state.user.luckLevel)} <small>/ 3 {tr('пункта')}</small>
          </strong>
        </div>
        <div className="chance">
          <small>Luck Level</small>
          <strong>{tr('Пункты удачи')}</strong>
        </div>
      </div>
      <progress aria-label="Luck Level" max={3} value={state.user.luckLevel} />
    </div>
  );
  const roundPanel = (
    <section className="card stack round-card">
      <div className="row">
        <h2>{tr('Ежедневный розыгрыш')}</h2>
      </div>
      <p className="round-intro">{tr('Примите участие в розыгрыше и испытайте свою удачу!')}</p>
      <div className="round-info">
        <div>
          <small>{tr('Раунды в день')}</small>
          <strong>
            {language === 'ru' ? '6:00–14:00 и 15:00–23:00 МСК' : '6:00–14:00 and 15:00–23:00 MSK'}
          </strong>
        </div>
        <div>
          <small>{tr('Награды')}</small>
          <strong>
            <span>{tr('Победа: +10 GLC')}</span> · {tr('Поражение: +0.01 пункта удачи')}
          </strong>
        </div>
      </div>
      <p className="muted">
        {round.active
          ? language === 'ru'
            ? `Итоги после ${formatDate(round.endAt!)} МСК · ${round.participants}/${round.maxParticipants} участников`
            : `Results after ${formatDate(round.endAt!)} MSK · ${round.participants}/${round.maxParticipants} participants`
          : language === 'ru'
            ? `Следующий старт ${formatDate(round.nextStartAt)} МСК`
            : `Next start ${formatDate(round.nextStartAt)} MSK`}
      </p>
      <details className="round-rules">
        <summary>{tr('Награды и правила раунда')}</summary>
        <p className="muted">
          {language === 'ru'
            ? 'Победитель получает 10 GLC. При проигрыше токены не начисляются, уровень удачи растёт на 0.01 пункта. При победе уровень удачи уменьшается вдвое. Максимум — 3 пункта. За пропуск раунда: −0.005 пункта, не ниже нуля. После пяти побед подряд уровень удачи сбрасывается.'
            : 'The winner receives 10 GLC. A loss gives no tokens and adds 0.01 luck points. A win halves Luck Level. The maximum is 3 points. Missing a round removes 0.005 points, never below zero. Five consecutive wins reset Luck Level.'}
        </p>
      </details>
      {round.active && (
        <p className="muted">
          {tr('Минимальный баланс')}: {formatMoney(round.minBalance ?? 0)} GLC.{' '}
          {tr('Участие не списывает средства.')} {tr('Подтверждённый TON-кошелёк обязателен.')}
        </p>
      )}
      <button
        aria-describedby={joinFeedback ? 'round-feedback' : undefined}
        disabled={busy || !round.active || round.participating}
        onClick={() => void run(join)}
      >
        {!round.active
          ? tr('Раунд завершён')
          : round.participating
            ? tr('Вы участвуете')
            : !state.wallet
              ? tr('Подключить кошелек')
              : !state.paymentVerified
                ? tr('Пройти верификацию (газ сети 0.1 GRAM)')
                : tr('Участвовать в розыгрыше')}
      </button>
      {joinFeedback && (
        <div
          id="round-feedback"
          ref={joinFeedbackRef}
          role={joinFeedback.error ? 'alert' : 'status'}
          className={`round-feedback ${joinFeedback.error ? 'error' : 'success'}`}
        >
          {joinFeedback.text}
          {joinFeedback.error && !!state.wallet && state.user.balance < (round.minBalance ?? 0) && (
            <button
              className="secondary"
              onClick={() => {
                if (tab !== '/') navigate('/');
                setTopUpRequest((value) => value + 1);
              }}
            >
              {tr('Пополнить баланс')}
            </button>
          )}
        </div>
      )}
    </section>
  );
  return (
    <>
      {(tab === '/' || tab === '/rewards') && (
        <header className={`header ${tab === '/rewards' ? 'rewards-header card' : ''}`}>
          <div className="brand">
            <Coins size={34} />
            <div className="brand-copy">
              <h1>GoodLuckCoin</h1>
              <small>
                {tab === '/'
                  ? 'Proof of Fortune'
                  : language === 'ru'
                    ? 'Испытайте свою удачу в ежедневных розыгрышах'
                    : 'Test your luck in daily draws'}
              </small>
            </div>
          </div>
          {tab === '/' && (
            <div
              className="header-language"
              role="group"
              aria-label={language === 'ru' ? 'Язык интерфейса' : 'Interface language'}
            >
              <button
                type="button"
                className={language === 'ru' ? 'active' : ''}
                aria-label="Русский"
                aria-pressed={language === 'ru'}
                disabled={busy}
                onClick={() => void run(() => changeLanguage('ru'))}
              >
                RU
              </button>
              <button
                type="button"
                className={language === 'en' ? 'active' : ''}
                aria-label="English"
                aria-pressed={language === 'en'}
                disabled={busy}
                onClick={() => void run(() => changeLanguage('en'))}
              >
                EN
              </button>
            </div>
          )}
        </header>
      )}
      <main className="container" aria-busy={busy}>
        {error && (
          <div role="alert" className="error app-error">
            <p>{error}</p>
            <button
              className="secondary"
              aria-label="Закрыть сообщение"
              onClick={() => setError('')}
            >
              {tr('Закрыть')}
            </button>
          </div>
        )}
        {notice && (
          <div role="status" className="success">
            {notice}
          </div>
        )}
        {tab === '/' && (
          <div className="home-grid">
            <Wallet
              state={state}
              run={run}
              refresh={refresh}
              topUpRequest={topUpRequest}
              language={language}
            />
            <section className="card balance">
              <div className="balance-main">
                <div>
                  <h2 className="balance-label">{tr('Доступный баланс')}</h2>
                  <p className="balance-amount">
                    {formatMoney(state.user.balance)} <span>GLC</span>
                  </p>
                </div>
                <span className="coin-disc">
                  <Coins size={24} aria-hidden="true" />
                </span>
              </div>
              {luckPanel}
            </section>
            {roundPanel}
            {state.tasks.length > 0 && (
              <section className="card stack tasks-card">
                <div className="row">
                  <h2>{tr('Задания')}</h2>
                  <span className="badge">
                    {state.tasks.filter((t) => t.completed).length}/{state.tasks.length}
                  </span>
                </div>
                {state.tasks.map((task) => (
                  <div className="inset stack" key={task.id}>
                    <strong>{task.title}</strong>
                    <p>
                      {tr('Награда')}: {task.reward} GLC
                    </p>
                    <div className="actions">
                      <a
                        className="button secondary"
                        href={task.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {tr('Открыть сообщество')}
                      </a>
                      <button
                        disabled={busy || task.completed}
                        onClick={() =>
                          void run(async () => {
                            await api('/tasks/claim', { taskId: task.id });
                            await refresh();
                            setNotice('Выполнение подтверждено, награда начислена.');
                          })
                        }
                      >
                        {task.completed ? tr('Выполнено') : tr('Проверить подписку')}
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
        {tab === '/rewards' && (
          <div className="stack">
            <section className="card balance">
              <div className="balance-main">
                <div>
                  <h2 className="balance-label">{tr('Ваш баланс')}</h2>
                  <p className="balance-amount">
                    {formatMoney(state.user.balance)} <span>GLC</span>
                  </p>
                </div>
                <span className="coin-disc">
                  <Trophy size={24} />
                </span>
              </div>
            </section>
            <section className="card stack">
              <h2>{tr('Ваш уровень удачи')}</h2>
              {luckPanel}
              <div className="inset luck-reference">
                <div>
                  <small>{tr('За проигрыш')}</small>
                  <strong>+0.01 пункта</strong>
                </div>
                <div>
                  <small>{tr('При победе')}</small>
                  <strong>Уровень × 0.5</strong>
                </div>
                <div>
                  <small>{tr('Максимальный уровень')}</small>
                  <strong>3 пункта</strong>
                </div>
              </div>
            </section>
            {roundPanel}
            <section className="card stack">
              <h2>{tr('Ваша статистика')}</h2>
              <div className="metrics">
                <div>
                  <small>
                    {tr('Всего побед')} / {tr('Всего розыгрышей')}
                  </small>
                  <strong>
                    {state.user.totalWins} / {state.user.totalDraws}
                  </strong>
                </div>
                <div>
                  <small>{tr('Выиграно в GLC')}</small>
                  <strong>{formatMoney(state.user.totalWinnings)} GLC</strong>
                </div>
              </div>
              <div className="metrics rewards-money-stats">
                <div>
                  <small>{tr('Выведено в GLC')}</small>
                  <strong>{formatMoney(state.totalWithdrawn)} GLC</strong>
                </div>
                <div>
                  <small>{language === 'ru' ? 'Поражения' : 'Losses'}</small>
                  <strong>{state.user.totalLosses}</strong>
                </div>
              </div>
            </section>
            <section className="card stack">
              <h2>{tr('Заявка на вывод')}</h2>
              <p className="muted">
                {tr('Минимальный баланс')}: {formatMoney(state.withdrawalMinimum)} GLC.{' '}
                {tr('Выплата обрабатывается вручную.')}
              </p>
              <p>
                {tr('Доступно')} {formatMoney(state.user.balance)} GLC · {tr('в резерве')}{' '}
                {formatMoney(state.reserved)} GLC
              </p>
              {state.withdrawalsEnabled ? (
                <>
                  <p className="terms">{state.withdrawalTerms}</p>
                  <label>
                    {tr('Сумма заявки, GLC')}
                    <input
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => {
                        setAmount(e.target.value);
                        withdrawalKey.current = null;
                      }}
                    />
                  </label>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={accepted}
                      onChange={(e) => setAccepted(e.target.checked)}
                    />
                    {tr('Принимаю условия ручного рассмотрения и выплаты')}
                  </label>
                  <p className="mono wrap">
                    {tr('Кошелёк получателя')}:{' '}
                    {state.wallet
                      ? tonAddress(state.wallet)
                      : tr('Сначала подтвердите кошелёк на главной')}
                  </p>
                  <button
                    disabled={busy || !accepted || !state.wallet}
                    onClick={() =>
                      void run(async () => {
                        withdrawalKey.current ??= crypto.randomUUID();
                        if (units(amount) < Math.round(state.withdrawalMinimum * 100))
                          throw Error(
                            language === 'ru'
                              ? `Минимальная сумма вывода: ${formatMoney(state.withdrawalMinimum)} GLC`
                              : `Minimum withdrawal: ${formatMoney(state.withdrawalMinimum)} GLC`,
                          );
                        await api('/withdrawals', {
                          amountUnits: units(amount),
                          requestId: withdrawalKey.current,
                          terms: state.withdrawalTerms,
                          wallet: state.wallet,
                        });
                        setAmount('');
                        withdrawalKey.current = null;
                        setAccepted(false);
                        await refresh();
                        setNotice(
                          language === 'ru'
                            ? 'Заявка создана. Сумма зарезервирована до решения администратора.'
                            : 'Request created. The amount is reserved until the administrator decides.',
                        );
                      })
                    }
                  >
                    {tr('Отправить заявку')}
                  </button>
                </>
              ) : (
                <p className="notice">
                  Заявки пока отключены: администратор должен опубликовать условия выплаты.
                </p>
              )}
            </section>
            <section className="card stack">
              <h2>{tr('Мои заявки')}</h2>
              {!state.withdrawals.length && <p className="muted">{tr('Заявок пока нет.')}</p>}
              {state.withdrawals.map((w) => (
                <div className="inset stack" key={w.id}>
                  <strong>{formatMoney(w.amount_units / 100)} GLC</strong>
                  <p>
                    {language === 'ru'
                      ? statusNames[w.status]
                      : (
                          {
                            pending: 'Under review',
                            approved: 'Approved, awaiting manual payout',
                            rejected: 'Rejected — reserve returned',
                            paid: 'Marked as paid by administrator',
                          } as const
                        )[w.status]}
                  </p>
                  <p className="mono wrap">
                    {tr('Кошелёк получателя')}: {tonAddress(w.wallet)}
                  </p>
                  <small>{formatDate(w.created_at)} MSK</small>
                  {w.note && <p>{w.note}</p>}
                  {w.status === 'paid' && (
                    <>
                      <p>
                        Администратор указал: {w.payout_amount} {w.payout_currency}
                      </p>
                      <p className="mono wrap">Транзакция: {w.transaction_hash}</p>
                    </>
                  )}
                </div>
              ))}
            </section>
          </div>
        )}
        {tab === '/history' && <Blocks state={state} language={language} />}
        {tab === '/more' && (
          <div className="stack">
            <button
              className="secondary"
              aria-label={tr('Обновить данные')}
              disabled={busy}
              onClick={() => void run(refresh)}
            >
              <RefreshCw size={16} /> {tr('Обновить данные')}
            </button>
            <section className="card stack">
              <h1>{tr('Пригласить друзей')}</h1>
              <p>
                {language === 'ru'
                  ? `Новый участник получает ${formatBonus(state.referralNewBonus)} GLC, пригласивший — ${formatBonus(state.referralInviterBonus)} GLC. Бонус начисляется один раз при первой регистрации по ссылке.`
                  : `A new member receives ${formatBonus(state.referralNewBonus)} GLC and the inviter receives ${formatBonus(state.referralInviterBonus)} GLC. The bonus is credited once on the first registration through the link.`}
              </p>
              <p>
                {tr('Приглашено')}: <strong>{state.user.totalReferrals}</strong>
              </p>
              <label>
                {tr('Ваша ссылка')}
                <input readOnly value={referral} onFocus={(e) => e.target.select()} />
              </label>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await navigator.clipboard.writeText(referral);
                    setNotice('Ссылка скопирована');
                  })
                }
              >
                {tr('Скопировать ссылку')}
              </button>
              <a
                className="button secondary"
                href={`https://t.me/share/url?url=${encodeURIComponent(referral)}&text=${encodeURIComponent('Присоединяйся к GoodLuckCoin — Proof-of-Fortune')}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {tr('Поделиться в Telegram')}
              </a>
            </section>
            <section className="card stack">
              <h2>GoodLuckCoin</h2>
              <p>
                {language === 'ru'
                  ? 'Proof of Fortune. Два раунда в день, уровень удачи и награды GLC.'
                  : 'Proof of Fortune. Two daily rounds, Luck Level and GLC rewards.'}
              </p>
              <a
                className="button secondary"
                href={language === 'ru' ? 'https://goodluckcoin.ru' : 'https://goodluckcoin.ru/en'}
                target="_blank"
                rel="noopener noreferrer"
              >
                {language === 'ru' ? 'О проекте' : 'About the project'}
              </a>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setTutorialPage(0);
                  setTutorialOpen(true);
                }}
              >
                {language === 'ru' ? 'Пройти обучение снова' : 'View tutorial again'}
              </button>
              <a
                className="button secondary"
                href="https://t.me/Good_luck_Coin"
                target="_blank"
                rel="noopener noreferrer"
              >
                {tr('Поддержка')}
              </a>
            </section>
            <section className="card stack language-card">
              <h2>{tr('Уведомления')}</h2>
              <p>
                {language === 'ru'
                  ? 'Получать сообщение в Telegram при начале нового раунда.'
                  : 'Receive a Telegram message when a new round starts.'}
              </p>
              <button
                className={state.user.roundNotificationsEnabled ? '' : 'secondary'}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api('/round-notifications', {
                      enabled: !state.user.roundNotificationsEnabled,
                    });
                    await refresh();
                  })
                }
              >
                {state.user.roundNotificationsEnabled
                  ? tr('Отключить уведомления')
                  : tr('Включить уведомления')}
              </button>
            </section>
            <section className="card stack language-card">
              <h2>{tr('Язык')}</h2>
              <div className="language-options">
                <button
                  className={language === 'ru' ? '' : 'secondary'}
                  disabled={busy}
                  onClick={() => void run(() => changeLanguage('ru'))}
                >
                  🇷🇺 Русский
                </button>
                <button
                  className={language === 'en' ? '' : 'secondary'}
                  disabled={busy}
                  onClick={() => void run(() => changeLanguage('en'))}
                >
                  🇬🇧 English
                </button>
              </div>
            </section>
          </div>
        )}
        {tab === '/admin' &&
          (state.isAdmin ? (
            <Admin run={run} refresh={refresh} />
          ) : (
            <section className="card">
              <h1>Нет доступа</h1>
              <p>Административные права проверяются сервером.</p>
            </section>
          ))}
        {!['/', '/rewards', '/history', '/more', '/admin'].includes(tab) && (
          <section className="card">
            <h1>{tr('Страница не найдена')}</h1>
            <button onClick={() => navigate('/')}>{tr('На главную')}</button>
          </section>
        )}
      </main>
      {(!state.user.onboardingCompleted || tutorialOpen) && (
        <Onboarding
          language={language}
          page={tutorialPage}
          busy={busy}
          canClose={state.user.onboardingCompleted}
          setPage={setTutorialPage}
          setLanguage={(next) => void run(() => changeLanguage(next))}
          complete={completeTutorial}
        />
      )}
      <nav className="navigation" aria-label="Основная навигация">
        {[
          { path: '/', name: tr('Главная'), icon: Home },
          { path: '/rewards', name: tr('Награды'), icon: Trophy },
          { path: '/history', name: tr('Блоки'), icon: Layers },
          { path: '/more', name: tr('Ещё'), icon: MoreHorizontal },
          ...(state.isAdmin ? [{ path: '/admin', name: tr('Админ'), icon: Shield }] : []),
        ].map(({ path, name, icon: Icon }) => (
          <a
            key={path}
            href={path}
            aria-current={tab === path ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              navigate(path);
            }}
          >
            <Icon size={20} />
            <span>{name}</span>
          </a>
        ))}
      </nav>
    </>
  );
}
