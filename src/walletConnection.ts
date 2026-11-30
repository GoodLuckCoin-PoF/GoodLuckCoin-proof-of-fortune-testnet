import type { TonConnectUI } from '@tonconnect/ui-react';

export async function openWalletConnection(
  ui: Pick<
    TonConnectUI,
    'connectionRestored' | 'connected' | 'disconnect' | 'setConnectRequestParameters' | 'openModal'
  >,
  challenge: () => Promise<{ payload: string }>,
) {
  await ui.connectionRestored;
  // Never let a restored session reuse connect parameters from an earlier attempt.
  ui.setConnectRequestParameters(null);
  if (ui.connected) await ui.disconnect();
  ui.setConnectRequestParameters({ state: 'loading' });
  try {
    const { payload } = await challenge();
    ui.setConnectRequestParameters({ state: 'ready', value: { tonProof: payload } });
    await ui.openModal();
  } catch (reason) {
    ui.setConnectRequestParameters(null);
    throw reason;
  }
}
