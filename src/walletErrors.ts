const reasonMessage = (reason: unknown) =>
  reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : '';

export function isPaymentCancelled(reason: unknown) {
  const message = reasonMessage(reason);
  return /user.*reject|reject.*user|transaction was not sent|transaction was cancel|user.*cancel/i.test(
    message,
  );
}

export function isInsufficientBalance(reason: unknown) {
  return /insufficient (?:funds|balance)|not enough (?:funds|balance|ton)|balance (?:is )?too low|недостаточно (?:средств|ton)|недостаточный баланс/i.test(
    reasonMessage(reason),
  );
}

export function isPaymentNotSent(reason: unknown) {
  return isPaymentCancelled(reason) || isInsufficientBalance(reason);
}

export function walletErrorMessage(reason: unknown) {
  if (isPaymentCancelled(reason)) return 'Вы отменили оплату. Перевод не отправлен.';
  if (isInsufficientBalance(reason))
    return 'Недостаточно TON для перевода и комиссии. Пополните кошелёк и попробуйте снова.';
  const message = reasonMessage(reason);
  if (/wallet.*not.*connect|not.*connected/i.test(message))
    return 'Кошелёк отключён. Подключите его заново.';
  if (/TON_CONNECT|TonConnect/i.test(message))
    return 'Не удалось выполнить действие в кошельке. Попробуйте ещё раз.';
  return message || 'Не удалось выполнить действие с кошельком. Попробуйте ещё раз.';
}
