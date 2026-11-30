import type { CSSProperties } from 'react';
import { ChevronLeft, ChevronRight, Rocket, Sparkles, X } from 'lucide-react';
import { Logo } from './Logo';
import type { Language } from './i18n';

const copy = {
  ru: [
    {
      title: 'Добро пожаловать в мир нового консенсуса Proof‑of‑Fortune',
      body: 'Уникальный механизм консенсуса, который сочетает случайность и системные ограничения для обеспечения справедливого распределения токенов.',
    },
    {
      title: 'Как работает Proof‑of‑Fortune',
      points: [
        'TON Testnet: тестовый раунд длится 15 минут',
        'Победители получают 10 GLC',
        'Проигравшие получают +0.01 к Luck Level',
        'Максимальный Luck Level: 3 пункта',
        'После 5 побед подряд Luck Level сбрасывается до 0',
      ],
    },
    {
      title: 'Увлекательный мир Proof‑of‑Fortune вас ждет',
      body: 'Начните участвовать в ежедневных розыгрышах, повышайте свой уровень удачи и зарабатывайте токены GLC. Каждое участие имеет значение!',
    },
  ],
  en: [
    {
      title: 'Welcome to the world of the new Proof‑of‑Fortune consensus',
      body: 'A unique consensus mechanism combining randomness and systemic constraints to ensure fair token distribution.',
    },
    {
      title: 'How Proof‑of‑Fortune works',
      points: [
        'TON Testnet: each test round lasts 15 minutes',
        'Winners receive 10 GLC',
        'Losers receive +0.01 to their Luck Level',
        'Maximum Luck Level: 3 points',
        'After 5 consecutive wins, Luck Level resets to 0',
      ],
    },
    {
      title: 'The exciting world of Proof‑of‑Fortune awaits you',
      body: 'Join daily draws, increase your luck level and earn GLC tokens. Every participation matters!',
    },
  ],
} as const;

export function Onboarding({
  language,
  page,
  busy,
  canClose,
  setPage,
  setLanguage,
  complete,
}: {
  language: Language;
  page: number;
  busy: boolean;
  canClose: boolean;
  setPage: (page: number) => void;
  setLanguage: (language: Language) => void;
  complete: () => void;
}) {
  const content = copy[language][page];
  return (
    <div className="tutorial" role="dialog" aria-modal="true" aria-labelledby="tutorial-title">
      <div className={`tutorial-shell tutorial-shell-${page + 1}`}>
        <div className="tutorial-top">
          <span />
          {canClose && (
            <button
              className="tutorial-close"
              aria-label={language === 'ru' ? 'Закрыть' : 'Close'}
              onClick={complete}
            >
              <X size={18} />
            </button>
          )}
        </div>
        <div className={`tutorial-content tutorial-content-${page + 1}`}>
          <div className={`tutorial-icon tutorial-icon-${page + 1}`} aria-hidden="true">
            {page === 0 ? (
              <Logo size={92} />
            ) : page === 1 ? (
              <Sparkles size={88} />
            ) : (
              <Rocket size={88} />
            )}
          </div>
          {page === 0 && (
            <div className="tutorial-language-wrap">
              <div className="tutorial-language-label">
                <span aria-hidden="true">◎</span>{' '}
                {language === 'ru' ? 'Выберите язык' : 'Choose language'}
              </div>
              <div
                className="tutorial-language"
                role="group"
                aria-label={language === 'ru' ? 'Выберите язык' : 'Choose language'}
              >
                <button
                  className={language === 'ru' ? 'active' : ''}
                  disabled={busy}
                  onClick={() => setLanguage('ru')}
                >
                  Русский
                </button>
                <button
                  className={language === 'en' ? 'active' : ''}
                  disabled={busy}
                  onClick={() => setLanguage('en')}
                >
                  English
                </button>
              </div>
            </div>
          )}
          <h1 id="tutorial-title">{content.title}</h1>
          {'body' in content && <p>{content.body}</p>}
          {'points' in content && (
            <ul className="tutorial-rules">
              {content.points.map((point, index) => (
                <li key={point} style={{ '--rule-index': `"0${index + 1}"` } as CSSProperties}>
                  {point}
                </li>
              ))}
            </ul>
          )}
          <div className="tutorial-progress" aria-label={`${page + 1} / 3`}>
            {[0, 1, 2].map((step) => (
              <span className={step === page ? 'active' : ''} key={step} />
            ))}
          </div>
        </div>
        <div className="tutorial-actions">
          {page > 0 ? (
            <button className="secondary" disabled={busy} onClick={() => setPage(page - 1)}>
              <ChevronLeft size={18} /> {language === 'ru' ? 'Назад' : 'Back'}
            </button>
          ) : (
            <span />
          )}
          <button
            className="tutorial-next"
            disabled={busy}
            onClick={() => (page === 2 ? complete() : setPage(page + 1))}
          >
            {page === 2
              ? language === 'ru'
                ? 'Начать'
                : 'Start'
              : language === 'ru'
                ? page === 0
                  ? 'Узнать'
                  : 'Далее'
                : page === 0
                  ? 'Learn more'
                  : 'Next'}
            {page < 2 && <ChevronRight size={18} />}
          </button>
        </div>
      </div>
    </div>
  );
}
