import {languageFromStorage,t,localizeMessage} from './i18n';
import { Logo as Coins } from './Logo';

export function Preloader({
  error,
  busy,
  retry,
}: {
  error: string;
  busy: boolean;
  retry: () => void;
}) {
  const language=languageFromStorage();
  return (
    <main className="preloader" aria-busy={busy}>
      <Coins className="preloader-logo" size={64} aria-hidden="true" />
      <div>
        <h1>GoodLuckCoin</h1>
        {!error && <p role="status">{t(language,'Загрузка...')}</p>}
      </div>
      {error ? (
        <>
          <p role="alert" className="error">
            {localizeMessage(language,error)}
          </p>
          <button disabled={busy} onClick={retry}>
            {t(language,'Повторить вход')}
          </button>
        </>
      ) : (
        <div className="preloader-track" aria-hidden="true">
          <span />
        </div>
      )}
    </main>
  );
}
