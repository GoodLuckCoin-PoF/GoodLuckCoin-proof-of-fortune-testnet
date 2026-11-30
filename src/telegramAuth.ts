export function readTelegramInitData(
  location: Pick<Location, 'search' | 'hash'> = window.location,
  webApp: { initData?: string } | undefined = window.Telegram?.WebApp,
) {
  if (webApp?.initData) return webApp.initData;
  const query = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  return hash.get('tgWebAppData') || query.get('tgWebAppData') || '';
}
