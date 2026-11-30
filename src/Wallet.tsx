import { useEffect, useRef, useState } from 'react';
import { useTonConnectUI, useTonWallet, useTonAddress, CHAIN } from '@tonconnect/ui-react';
import { WalletCards, BadgeCheck, LoaderCircle } from 'lucide-react';
import { paymentSearchRemaining, verificationState, type PaymentStage } from './verificationState';
import { isPaymentNotSent, walletErrorMessage as errorMessage } from './walletErrors';
import { openWalletConnection } from './walletConnection';
import type { State, Invoice } from './api';
import { api, tonAddress } from './api';
import { t, type Language } from './i18n';

export function Wallet({
  state,
  run,
  refresh,
  topUpRequest,
  language,
}: {
  state: State;
  run: (fn: () => Promise<void>) => Promise<void>;
  refresh: () => Promise<void>;
  topUpRequest: number;
  language: Language;
}) {
  const tr = (text: string) => t(language, text);
  const [ui] = useTonConnectUI();
  const wallet = useTonWallet();
  const address = useTonAddress();
  const displayAddress = address ? tonAddress(address) : '';
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [error, setError] = useState('');
  const [cancelledMessage, setCancelledMessage] = useState('');
  const [working, setWorking] = useState(false);
  const [paymentStage, setPaymentStage] = useState<PaymentStage>('idle');
  const mounted = useRef(true);
  const searchTimeoutInFlight = useRef<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const boundWallet = useRef(state.wallet);
  const expectedProofPayload = useRef<string | null>(null);
  const runRef = useRef(run),
    refreshRef = useRef(refresh);
  boundWallet.current = state.wallet;
  runRef.current = run;
  refreshRef.current = refresh;
  useEffect(() => {
    errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('wallet') === '1')
      document.getElementById('ton-wallet')?.scrollIntoView();
  }, []);
  useEffect(() => {
    mounted.current = true;
    const off = ui.onStatusChange(
      (connected) => {
        if (!connected) return;
        if (connected.account.chain !== CHAIN.MAINNET) {
          setError('Выберите TON mainnet в кошельке и подключитесь заново.');
          return;
        }
        if (connected.account.address === boundWallet.current) return;
        const proof = connected.connectItems?.tonProof;
        // TonConnect emits a restored connection on startup. Its ton_proof belongs to
        // an earlier app session and must never be submitted for a newly issued nonce.
        if (!expectedProofPayload.current) return;
        if (!proof || !('proof' in proof)) {
          setError(
            'Кошелёк не подтвердил владение адресом. Подключитесь заново и разрешите подпись.',
          );
          return;
        }
        if (proof.proof.payload !== expectedProofPayload.current) return;
        void runRef.current(async () => {
          try {
            await api('/wallet/bind', {
              address: connected.account.address,
              chain: connected.account.chain,
              walletStateInit: connected.account.walletStateInit,
              publicKey: connected.account.publicKey,
              proof: proof.proof,
            });
            expectedProofPayload.current = null;
            await refreshRef.current();
            if (mounted.current) setError('');
          } catch (reason) {
            expectedProofPayload.current = null;
            await ui.disconnect().catch(() => {});
            if (mounted.current) setError(errorMessage(reason));
          }
        });
      },
      (reason) => {
        if (mounted.current) setError(errorMessage(reason));
      },
    );
    return () => {
      mounted.current = false;
      off();
    };
  }, [ui]);
  function perform(action: () => Promise<void>) {
    return run(async () => {
      setWorking(true);
      setError('');
      setCancelledMessage('');
      try {
        await action();
      } catch (reason) {
        if (mounted.current) {
          if (isPaymentNotSent(reason)) setCancelledMessage(errorMessage(reason));
          else setError(errorMessage(reason));
        }
      } finally {
        if (mounted.current) setWorking(false);
      }
    });
  }
  async function connect() {
    // Restoration can complete between a click and the challenge response.
    // Wait for it before deciding whether the SDK needs a disconnect.
    expectedProofPayload.current = null;
    await openWalletConnection(ui, async () => {
      const challenge = await api<{ payload: string }>('/wallet/challenge', {});
      expectedProofPayload.current = challenge.payload;
      return challenge;
    });
  }
  async function disconnect() {
    await ui.connectionRestored;
    if (ui.connected) await ui.disconnect().catch(() => {});
    expectedProofPayload.current = null;
    await api('/wallet/unbind', {});
    await refresh();
  }
  async function deposit() {
    setPaymentStage('idle');
    await ui.connectionRestored;
    if (!ui.account || ui.account.chain !== CHAIN.MAINNET)
      throw Error('Подключите TON mainnet кошелёк.');
    const next = await api<Invoice>('/deposits/invoice', { tonAmount: '0.1' });
    if (mounted.current) setInvoice(next);
    if (ui.account.address !== next.sender)
      throw Error('Подключён другой кошелёк. Подтвердите его заново.');
    const prepared = await api<Invoice>('/deposits/prepare', { invoiceId: next.id });
    if (mounted.current) setInvoice(prepared);
    setPaymentStage('wallet');
    try {
      await ui.sendTransaction({
        validUntil: Math.min(
          Math.floor(Date.now() / 1000) + 300,
          Math.floor(prepared.expiresAt / 1000),
        ),
        network: CHAIN.MAINNET,
        from: prepared.sender,
        messages: [
          {
            address: prepared.recipientAddress,
            amount: prepared.nanoTon,
            payload: prepared.payload,
          },
        ],
      });
      if (mounted.current) setPaymentStage('sent');
    } catch (reason) {
      if (isPaymentNotSent(reason)) {
        if (mounted.current) setPaymentStage('cancelled');
        const cancelled = await api<Invoice>('/deposits/cancel', { invoiceId: prepared.id });
        if (mounted.current) setInvoice(cancelled);
      } else if (mounted.current) setPaymentStage('unknown');
      throw reason;
    } finally {
      await refresh().catch(() => {});
    }
  }
  const verified =
    !!wallet && wallet.account.chain === CHAIN.MAINNET && wallet.account.address === state.wallet;
  const confirmed =
    invoice && state.invoices.find((item) => item.id === invoice.id && item.confirmed);
  const submitted = state.invoices.some(
    (item) => !item.confirmed && !item.cancelled && item.submitted && item.expiresAt > Date.now(),
  );
  const localPending =
    !!invoice &&
    !confirmed &&
    !invoice.cancelled &&
    invoice.submitted &&
    invoice.expiresAt > Date.now();
  const activeSearch = state.invoices.find(
    (item) =>
      item.submitted &&
      item.submittedAt &&
      !item.confirmed &&
      !item.cancelled &&
      item.expiresAt > Date.now(),
  );
  useEffect(() => {
    if (!activeSearch?.submittedAt) return;
    const invoiceId = activeSearch.id;
    const finishSearch = async () => {
      if (searchTimeoutInFlight.current === invoiceId) return;
      searchTimeoutInFlight.current = invoiceId;
      try {
        const cancelled = await api<Invoice>('/deposits/cancel', { invoiceId });
        if (!mounted.current) return;
        setInvoice(cancelled);
        setPaymentStage('cancelled');
        setCancelledMessage(tr('Транзакция не найдена'));
        await refreshRef.current();
      } catch {
        await refreshRef.current().catch(() => {});
      } finally {
        searchTimeoutInFlight.current = null;
      }
    };
    const timer = window.setTimeout(
      () => void finishSearch(),
      paymentSearchRemaining(activeSearch.submittedAt),
    );
    return () => window.clearTimeout(timer);
  }, [activeSearch?.id, activeSearch?.submittedAt, language]);
  useEffect(() => {
    if (!cancelledMessage) return;
    const timer = window.setTimeout(() => setCancelledMessage(''), 8000);
    return () => window.clearTimeout(timer);
  }, [cancelledMessage]);
  const buttonState = verificationState({
    working,
    stage: paymentStage,
    pending: submitted || localPending,
    confirmed: !!confirmed,
  });
  const consumedTopUp = useRef(0);
  const topUpAction = useRef<() => void>(() => {});
  topUpAction.current = () => {
    document.getElementById('ton-wallet')?.scrollIntoView({ block: 'start' });
    if (working) return;
    if (buttonState.disabled) return;
    void perform(verified ? deposit : connect);
  };
  useEffect(() => {
    if (topUpRequest > consumedTopUp.current) {
      consumedTopUp.current = topUpRequest;
      topUpAction.current();
    }
  }, [topUpRequest]);
  return (
    <section className="card stack wallet-card" id="ton-wallet">
      <h2>{tr('Ваш профиль')}</h2>
      {verified ? (
        <>
          <div className="wallet-account">
            <WalletCards size={22} />
            <div>
              <small>{tr('Кошелёк')}</small>
              <strong title={displayAddress}>
                {displayAddress.slice(0, 6)}…{displayAddress.slice(-4)}
              </strong>
            </div>
            <button
              className="secondary"
              disabled={working}
              onClick={() => void perform(disconnect)}
            >
              {tr('Отключить')}
            </button>
          </div>
          <button
            className="deposit-button"
            disabled={buttonState.disabled || !state.paymentsEnabled}
            aria-busy={buttonState.spinning}
            onClick={() => {
              if (submitted) {
                setError(
                  'Предыдущий платёж ещё активен. Новый запрос будет доступен после его завершения.',
                );
                return;
              }
              void perform(deposit);
            }}
          >
            {buttonState.spinning ? (
              <LoaderCircle size={18} className="verification-spinner" aria-hidden="true" />
            ) : (
              <BadgeCheck size={18} aria-hidden="true" />
            )}
            <span aria-live="polite">{tr(buttonState.label)}</span>
          </button>
          <p className="wallet-rate">{tr('0.1 GRAM газ сети')}</p>
        </>
      ) : (
        <button
          className="secondary wallet-connect"
          disabled={working}
          onClick={() => void perform(connect)}
        >
          <WalletCards size={16} />
          {working
            ? tr('Подключение…')
            : wallet
              ? tr('Подтвердить кошелек')
              : tr('Подключить кошелек')}
        </button>
      )}
      {error && (
        <div ref={errorRef} role="alert" className="error wallet-error">
          {error}
        </div>
      )}
      {cancelledMessage && (
        <p role="status" className="muted">
          {cancelledMessage}
        </p>
      )}
      {confirmed && (
        <p role="status" className="success">
          {tr('Зачислено')} {confirmed.glc} GLC.
        </p>
      )}
    </section>
  );
}
