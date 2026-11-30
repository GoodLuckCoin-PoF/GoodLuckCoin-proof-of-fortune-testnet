import { useEffect } from 'react';

export function requestFullscreen() {
  const app = window.Telegram?.WebApp;
  for (const setColor of [
    app?.setBackgroundColor,
    app?.setHeaderColor,
    app?.setBottomBarColor,
  ]) {
    try {
      setColor?.('#000000');
    } catch {
      // Unsupported Telegram clients still use the document and theme meta colors.
    }
  }
  try {
    if (app?.disableVerticalSwipes && (!app.isVersionAtLeast || app.isVersionAtLeast('7.7')))
      app.disableVerticalSwipes();
    if (
      app?.requestFullscreen &&
      !app.isFullscreen &&
      (!app.isVersionAtLeast || app.isVersionAtLeast('8.0'))
    )
      app.requestFullscreen();
  } catch {
    // Older clients and Telegram Web keep the expanded viewport instead.
    app?.expand?.();
  }
}

export function useTelegramViewport() {
  useEffect(() => {
    const app = window.Telegram?.WebApp;
    const update = () => {
      for (const [prefix, insets] of [
        ['safe', app?.safeAreaInset],
        ['content', app?.contentSafeAreaInset],
      ] as const) {
        for (const side of ['top', 'bottom', 'left', 'right'] as const) {
          const value = insets?.[side];
          document.documentElement.style.setProperty(
            `--app-${prefix}-${side}`,
            `${typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0}px`,
          );
        }
      }
    };
    const events = [
      'safeAreaChanged',
      'contentSafeAreaChanged',
      'fullscreenChanged',
      'fullscreenFailed',
      'viewportChanged',
    ];
    update();
    for (const event of events) app?.onEvent?.(event, update);
    return () => {
      for (const event of events) app?.offEvent?.(event, update);
    };
  }, []);
}
