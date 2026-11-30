export type PaymentStage = 'idle' | 'wallet' | 'sent' | 'cancelled' | 'unknown';
export const PAYMENT_SEARCH_MS = 180000;
export const paymentSearchRemaining = (submittedAt: number, now = Date.now()) =>
  Math.max(0, submittedAt + PAYMENT_SEARCH_MS - now);

export function verificationState({
  working,
  stage,
  pending,
  confirmed,
}: {
  working: boolean;
  stage: PaymentStage;
  pending: boolean;
  confirmed: boolean;
}) {
  if (confirmed) return { label: 'Верификация пройдена', spinning: false, disabled: false };
  if (stage === 'wallet')
    return { label: 'Подтвердите в кошельке…', spinning: true, disabled: true };
  if (pending && stage !== 'cancelled')
    return { label: 'Поиск транзакции…', spinning: true, disabled: true };
  if (working) return { label: 'Подготовка…', spinning: true, disabled: true };
  return { label: 'Верификация', spinning: false, disabled: false };
}
