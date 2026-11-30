import { Address, beginCell, Cell, contractAddress, loadStateInit } from '@ton/core';
import {
  createHash,
  createPublicKey,
  verify,
  randomBytes,
  randomUUID,
  randomInt,
} from 'node:crypto';
import { ensure, HttpError, integer } from './errors.mjs';
const sha = (value) => createHash('sha256').update(value).digest();
const WALLET_TG_CODE_HASH = '9149ae51c1e4689710cebf7830297b16acfbadb363a920a537893e7ffeeca768';
const STANDARD_WALLETS = new Map([
  ['a0cfc2c48aee16a271f2cfc0b7382d81756cecb1017d077faaab3bb602f6868c', 'v1'],
  ['d4902fcc9fad74698fa8e353220a68da0dcf72e32bcb2eb9ee04217c17d3062c', 'v1'],
  ['587cc789eff1c84f46ec3797e45fc809a14ff5ae24f1e0c7a6a99cc9dc9061ff', 'v1'],
  ['5c9a5e68c108e18721a07c42f9956bfb39ad77ec6d624b60c576ec88eee65329', 'v2'],
  ['fe9530d3243853083ef2ef0b4c2908c0abf6fa1c31ea243aacaa5bf8c7d753f1', 'v2'],
  ['b61041a58a7980b946e8fb9e198e3c904d24799ffa36574ea4251c41a566f581', 'v3'],
  ['84dafa449f98a6987789ba232358072bc0f76dc4524002a5d0918b9a75d2d599', 'v3'],
  ['64dd54805522c5be8a9db59cea0105ccf0d08786ca79beb8cb79e880a8d7322d', 'v4'],
  ['feb5ff6820e2ff0d9483e7e0d62c817d846789fb4ae580c878866d959dabd5c0', 'v4'],
  ['20834b7b72b112147e1b2fb457b84e74d1a30f04f737d4f62a668e9552d2b72f', 'v5'],
]);

export function parseWalletStateInit(encoded, wallet) {
  ensure(
    typeof encoded === 'string' &&
      encoded.length <= 32768 &&
      encoded.length % 4 === 0 &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(encoded),
    400,
    'Кошелёк не передал корректный walletStateInit',
  );
  try {
    const roots = Cell.fromBoc(Buffer.from(encoded, 'base64'));
    ensure(roots.length === 1, 400, 'Кошелёк не передал корректный walletStateInit');
    const stateInit = loadStateInit(roots[0].beginParse());
    const wanted = Address.parse(address(wallet));
    ensure(
      contractAddress(wanted.workChain, stateInit).equals(wanted),
      401,
      'walletStateInit не соответствует адресу кошелька',
    );
    return stateInit;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Кошелёк не передал корректный walletStateInit');
  }
}

export function standardWalletPublicKey(stateInit) {
  if (!stateInit.code || !stateInit.data) return null;
  const version = STANDARD_WALLETS.get(stateInit.code.hash().toString('hex'));
  if (!version) return null;
  try {
    const data = stateInit.data.beginParse();
    if (version === 'v5') {
      data.loadBoolean();
      data.loadUint(32);
      data.loadUint(32);
    } else {
      data.loadUint(32);
      if (version === 'v3' || version === 'v4') data.loadUint(32);
    }
    return data.loadBuffer(32);
  } catch {
    return null;
  }
}

function cellFromApi(value) {
  ensure(typeof value === 'string' && value.length <= 65536, 502, 'TON API вернул неверный код');
  const bytes =
    /^[a-fA-F0-9]+$/.test(value) && value.length % 2 === 0
      ? Buffer.from(value, 'hex')
      : Buffer.from(value, 'base64');
  const roots = Cell.fromBoc(bytes);
  ensure(roots.length === 1, 502, 'TON API вернул неверный код');
  return roots[0];
}

function getterPublicKey(result) {
  ensure(result?.success === true && result.exit_code === 0, 409, 'Walt не вернул публичный ключ');
  const item = result.stack?.[0];
  ensure(item?.type === 'num' && typeof item.num === 'string', 502, 'TON API вернул неверный ключ');
  let value;
  try {
    value = BigInt(item.num);
  } catch {
    throw new HttpError(502, 'TON API вернул неверный ключ');
  }
  ensure(value >= 0n && value < 1n << 256n, 502, 'TON API вернул неверный ключ');
  return Buffer.from(value.toString(16).padStart(64, '0'), 'hex');
}
export function address(raw) {
  ensure(typeof raw === 'string' && raw.length <= 100, 400, 'Некорректный TON-адрес');
  try {
    if (Address.isFriendly(raw))
      ensure(!Address.parseFriendly(raw).isTestOnly, 400, 'Нужен адрес основной сети TON');
    const parsed = Address.parse(raw);
    ensure(parsed.workChain === 0, 400, 'Поддерживаются кошельки basechain');
    return parsed.toRawString();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Некорректный TON-адрес');
  }
}
export function verifyWalletProof({ wallet, proof, publicKey, nonce, origin, now }) {
  const parsed = Address.parse(address(wallet));
  const timestamp =
    typeof proof?.timestamp === 'string' && /^\d{1,16}$/.test(proof.timestamp)
      ? Number(proof.timestamp)
      : proof?.timestamp;
  ensure(
    proof &&
      proof.payload === nonce &&
      Number.isSafeInteger(timestamp) &&
      timestamp >= 0 &&
      now / 1000 - timestamp >= -30 &&
      now / 1000 - timestamp <= 300,
    401,
    'Подтверждение кошелька устарело',
  );
  const domain = new URL(origin).hostname;
  ensure(
    proof.domain?.value === domain && proof.domain.lengthBytes === Buffer.byteLength(domain),
    401,
    'Неверный домен кошелька',
  );
  ensure(
    typeof proof.signature === 'string' &&
      /^[A-Za-z0-9+/]{86}==$/.test(proof.signature) &&
      /^[a-fA-F0-9]{64}$/.test(publicKey),
    401,
    'Некорректная подпись кошелька',
  );
  const wc = Buffer.alloc(4);
  wc.writeInt32BE(parsed.workChain);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(Buffer.byteLength(domain));
  const ts = Buffer.alloc(8);
  ts.writeBigUInt64LE(BigInt(timestamp));
  const message = Buffer.concat([
    Buffer.from('ton-proof-item-v2/'),
    wc,
    parsed.hash,
    len,
    Buffer.from(domain),
    ts,
    Buffer.from(nonce),
  ]);
  const digest = sha(
    Buffer.concat([Buffer.from([255, 255]), Buffer.from('ton-connect'), sha(message)]),
  );
  const key = createPublicKey({
    key: Buffer.concat([
      Buffer.from('302a300506032b6570032100', 'hex'),
      Buffer.from(publicKey, 'hex'),
    ]),
    format: 'der',
    type: 'spki',
  });
  ensure(
    verify(null, digest, key, Buffer.from(proof.signature, 'base64')),
    401,
    'Некорректная подпись кошелька',
  );
  return parsed.toRawString();
}
export function parseTon(value) {
  ensure(
    typeof value === 'string' && /^\d{1,2}(?:\.\d{1,4})?$/.test(value),
    400,
    'Укажите сумму TON с точностью до 4 знаков',
  );
  const [whole, fraction = ''] = value.split('.');
  const nano = BigInt(whole) * 1000000000n + BigInt(fraction.padEnd(9, '0'));
  ensure(nano >= 100000000n && nano <= 10000000000n, 400, 'Сумма депозита: от 0.1 до 10 TON');
  return nano;
}
export function createTon({ store, config, fetcher = fetch }) {
  async function api(route) {
    try {
      const response = await fetcher(`https://tonapi.io/v2${route}`, {
        headers: config.tonapiKey ? { Authorization: `Bearer ${config.tonapiKey}` } : {},
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('TON API response');
      return await response.json();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, 'Не удалось проверить сеть TON. Повторите позже');
    }
  }
  async function walletPublicKey(wallet, stateInit) {
    const codeHash = stateInit.code?.hash().toString('hex');
    if (codeHash !== WALLET_TG_CODE_HASH) {
      const key = standardWalletPublicKey(stateInit);
      ensure(key, 400, 'Этот тип TON-кошелька пока не поддерживается');
      return key;
    }
    const account = await api(`/blockchain/accounts/${encodeURIComponent(wallet)}`);
    ensure(
      account.status === 'active' && account.code,
      409,
      'Сначала активируйте Walt переводом в сети TON',
    );
    let activeCode;
    try {
      activeCode = cellFromApi(account.code);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, 'TON API вернул неверный код кошелька');
    }
    ensure(
      activeCode.hash().toString('hex') === WALLET_TG_CODE_HASH,
      401,
      'Активный контракт Walt не соответствует walletStateInit',
    );
    return getterPublicKey(
      await api(`/blockchain/accounts/${encodeURIComponent(wallet)}/methods/get_public_key`),
    );
  }
  function challenge(userId, now) {
    const nonce = randomBytes(32).toString('hex');
    store.run('DELETE FROM wallet_nonces WHERE expires_at<=?', now);
    store.run(
      'INSERT INTO wallet_nonces(user_id,nonce,expires_at) VALUES (?,?,?)',
      userId,
      nonce,
      now + 300000,
    );
    return { payload: nonce };
  }
  async function bind(userId, data, now) {
    ensure(data.chain === '-239', 400, 'Подключите кошелёк TON mainnet');
    const wallet = address(data.address);
    ensure(
      typeof data.proof?.payload === 'string' && /^[a-f0-9]{64}$/.test(data.proof.payload),
      401,
      'Запросите новое подтверждение кошелька',
    );
    const nonce = store.get(
      'SELECT * FROM wallet_nonces WHERE user_id=? AND nonce=? AND expires_at>?',
      userId,
      data.proof.payload,
      now,
    );
    ensure(nonce, 401, 'Запросите новое подтверждение кошелька');
    const stateInit = parseWalletStateInit(data.walletStateInit, wallet);
    const publicKey = await walletPublicKey(wallet, stateInit);
    if (data.publicKey !== undefined) {
      ensure(
        typeof data.publicKey === 'string' &&
          /^[a-fA-F0-9]{64}$/.test(data.publicKey) &&
          publicKey.equals(Buffer.from(data.publicKey, 'hex')),
        401,
        'Публичный ключ кошелька не прошёл проверку',
      );
    }
    verifyWalletProof({
      wallet,
      proof: data.proof,
      publicKey: publicKey.toString('hex'),
      nonce: nonce.nonce,
      origin: config.origin,
      now,
    });
    store.transaction(() => {
      const fresh = store.get(
        'SELECT nonce FROM wallet_nonces WHERE user_id=? AND nonce=? AND expires_at>?',
        userId,
        nonce.nonce,
        now,
      );
      ensure(fresh?.nonce === nonce.nonce, 401, 'Подтверждение уже использовано');
      store.run('DELETE FROM wallet_nonces WHERE user_id=? AND nonce=?', userId, nonce.nonce);
      store.run(
        'INSERT INTO wallets VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET address=excluded.address,verified_at=excluded.verified_at',
        userId,
        wallet,
        now,
      );
      store.audit(userId, 'wallet_bound', { wallet }, now);
    });
    return { wallet };
  }
  function invoice(userId, tonAmount, now) {
    ensure(
      config.paymentsEnabled && config.depositWallet,
      503,
      'Реальные депозиты пока не включены',
    );
    const wallet = store.get('SELECT address FROM wallets WHERE user_id=?', userId);
    ensure(wallet, 409, 'Сначала подтвердите подключённый кошелёк');
    const nano = parseTon(tonAmount),
      glcUnits = Number(nano / 100000n);
    return store.transaction(() => {
      const existing = store.get(
        'SELECT * FROM invoices WHERE user_id=? AND confirmed_at IS NULL AND cancelled_at IS NULL AND expires_at>? ORDER BY created_at DESC LIMIT 1',
        userId,
        now,
      );
      if (existing) {
        ensure(
          existing.nano_ton === nano.toString() && existing.sender === wallet.address,
          409,
          'У вас уже есть активный счёт на другую сумму или кошелёк',
        );
        return publicInvoice(existing);
      }
      ensure(
        store.get(
          'SELECT count(*) n FROM invoices WHERE confirmed_at IS NULL AND cancelled_at IS NULL AND expires_at>?',
          now,
        ).n < 100,
        503,
        'Платёжная очередь заполнена. Повторите позже',
      );
      let memo;
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = `${randomInt(100000000, 1000000000)}${randomInt(100000000, 1000000000)}`;
        if (!store.get('SELECT 1 FROM invoices WHERE memo=?', candidate)) {
          memo = candidate;
          break;
        }
      }
      ensure(memo, 503, 'Не удалось создать ID платежа. Повторите позже');
      const id = randomUUID(),
        expires = now + 1800000;
      store.run(
        'INSERT INTO invoices(id,user_id,sender,recipient,nano_ton,glc_units,memo,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id,
        userId,
        wallet.address,
        config.depositWallet,
        nano.toString(),
        glcUnits,
        memo,
        now,
        expires,
      );
      return publicInvoice(store.get('SELECT * FROM invoices WHERE id=?', id));
    });
  }
  function publicInvoice(row) {
    return {
      id: row.id,
      recipient: row.recipient,
      recipientAddress: Address.parse(row.recipient).toString({
        bounceable: false,
        testOnly: false,
      }),
      sender: row.sender,
      nanoTon: row.nano_ton,
      glc: row.glc_units / 100,
      memo: row.memo,
      expiresAt: row.expires_at,
      submittedAt: row.submitted_at || null,
      submitted: !!row.submitted_at,
      cancelled: !!row.cancelled_at,
      confirmed: !!row.confirmed_at,
      transactionHash: row.transaction_hash,
      payload: beginCell()
        .storeUint(0, 32)
        .storeStringTail(row.memo)
        .endCell()
        .toBoc()
        .toString('base64'),
    };
  }
  function prepare(userId, id, now) {
    ensure(config.paymentsEnabled, 503, 'Депозиты отключены');
    return store.transaction(() => {
      const row = store.get('SELECT * FROM invoices WHERE id=? AND user_id=?', id, userId);
      ensure(
        row && !row.confirmed_at && !row.cancelled_at && row.expires_at > now,
        409,
        'Счёт недоступен или истёк',
      );
      ensure(
        row.recipient === config.depositWallet &&
          store.get('SELECT address FROM wallets WHERE user_id=?', userId)?.address === row.sender,
        409,
        'Реквизиты изменились. Не отправляйте перевод по этому счёту',
      );
      ensure(
        !row.submitted_at,
        409,
        'Перевод уже запрашивался. Проверьте кошелёк и дождитесь сверки; повторная отправка заблокирована',
      );
      store.run('UPDATE invoices SET submitted_at=? WHERE id=?', now, id);
      return publicInvoice({ ...row, submitted_at: now });
    });
  }
  function cancel(userId, id, now) {
    return store.transaction(() => {
      const row = store.get('SELECT * FROM invoices WHERE id=? AND user_id=?', id, userId);
      ensure(row, 404, 'Счёт не найден');
      ensure(!row.confirmed_at, 409, 'Платёж уже зачислен');
      if (!row.cancelled_at) {
        store.run('UPDATE invoices SET cancelled_at=? WHERE id=?', now, id);
        store.audit(userId, 'deposit_cancelled_by_user', { invoiceId: id }, now);
      }
      return publicInvoice(store.get('SELECT * FROM invoices WHERE id=?', id));
    });
  }
  function ingest(tx, now) {
    if (
      tx?.success !== true ||
      tx.aborted !== false ||
      !/^[a-fA-F0-9]{64}$/.test(tx.hash || '') ||
      !Number.isSafeInteger(tx.utime) ||
      tx.utime > now / 1000 - 30
    )
      return false;
    const msg = tx.in_msg;
    if (msg?.msg_type !== 'int_msg' || msg.bounced !== false) return false;
    let memo;
    try {
      if (
        typeof msg.raw_body !== 'string' ||
        !/^[a-fA-F0-9]+$/.test(msg.raw_body) ||
        msg.raw_body.length > 4096
      )
        return false;
      const cells = Cell.fromBoc(Buffer.from(msg.raw_body, 'hex'));
      if (cells.length !== 1) return false;
      const body = cells[0].beginParse();
      if (body.loadUint(32) !== 0) return false;
      memo = body.loadStringTail();
    } catch {
      return false;
    }
    let source, destination, account;
    try {
      source = address(msg.source?.address);
      destination = address(msg.destination?.address);
      account = address(tx.account?.address);
    } catch {
      return false;
    }
    if (destination !== config.depositWallet || account !== config.depositWallet) return false;
    const invoice = store.get('SELECT * FROM invoices WHERE memo=?', memo);
    if (
      !invoice ||
      invoice.sender !== source ||
      invoice.recipient !== destination ||
      tx.utime * 1000 < invoice.created_at - 30000 ||
      tx.utime * 1000 > invoice.expires_at
    )
      return false;
    const value = msg.value;
    if (
      !(
        (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) ||
        (typeof value === 'string' && /^\d+$/.test(value))
      ) ||
      BigInt(value) !== BigInt(invoice.nano_ton)
    )
      return false;
    const txHash = tx.hash.toLowerCase();
    return store.transaction(() => {
      const fresh = store.get('SELECT * FROM invoices WHERE id=?', invoice.id);
      if (fresh.confirmed_at) return false;
      if (store.get('SELECT 1 FROM invoices WHERE transaction_hash=?', txHash)) return false;
      store.credit(
        invoice.user_id,
        invoice.glc_units,
        `deposit:${txHash}`,
        'deposit',
        invoice.id,
        'ton-indexer',
        now,
      );
      store.run(
        'UPDATE invoices SET transaction_hash=?,confirmed_at=? WHERE id=?',
        txHash,
        now,
        invoice.id,
      );
      store.audit(
        'ton-indexer',
        'deposit_confirmed',
        { invoiceId: invoice.id, transactionHash: txHash },
        now,
      );
      return true;
    });
  }
  async function check(userId, id, transactionHash, now) {
    ensure(config.paymentsEnabled, 503, 'Депозиты отключены');
    const row = store.get('SELECT * FROM invoices WHERE id=? AND user_id=?', id, userId);
    ensure(row, 404, 'Счёт не найден');
    if (transactionHash) {
      ensure(
        /^[a-fA-F0-9]{64}$/.test(transactionHash),
        400,
        'Укажите hash входящей транзакции получателя, не BOC кошелька',
      );
      ingest(await api(`/blockchain/transactions/${transactionHash.toLowerCase()}`), now);
    }
    return publicInvoice(store.get('SELECT * FROM invoices WHERE id=?', id));
  }
  async function scan(now) {
    if (!config.paymentsEnabled) return;
    const oldest = store.get(
      'SELECT min(created_at) t FROM invoices WHERE confirmed_at IS NULL AND created_at>?',
      now - 86400000,
    ).t;
    if (oldest === null) return;
    let before = '';
    // Bounded scan for MVP. Older unmatched payments can be reconciled by receiver tx hash.
    for (let page = 0; page < 5; page++) {
      const result = await api(
        `/blockchain/accounts/${encodeURIComponent(config.depositWallet)}/transactions?limit=100${before ? `&before_lt=${before}` : ''}`,
      );
      ensure(Array.isArray(result.transactions), 502, 'Некорректный ответ TON API');
      for (const tx of result.transactions) ingest(tx, now);
      const last = result.transactions.at(-1);
      if (!last || result.transactions.length < 100 || last.utime * 1000 < oldest - 30000) return;
      ensure(Number.isSafeInteger(last.lt) && last.lt > 0, 502, 'Некорректный TON lt');
      before = String(last.lt);
    }
    console.error(
      JSON.stringify({
        event: 'ton_scan_backlog',
        action: 'reconcile older invoices by receiver transaction hash',
      }),
    );
  }
  function requestWithdrawal(userId, data, now) {
    ensure(config.withdrawalsEnabled, 503, 'Приём заявок пока не включён');
    ensure(
      data.terms === config.withdrawalTerms || data.terms === config.withdrawalTermsEn,
      409,
      'Условия изменились. Обновите приложение',
    );
    const minimum = config.withdrawalMinimumUnits ?? 500000;
    const amount = integer(data.amountUnits, minimum, 100000000);
    ensure(/^[a-f0-9-]{36}$/.test(data.requestId || ''), 400, 'Требуется requestId');
    const wallet = store.get('SELECT address FROM wallets WHERE user_id=?', userId);
    ensure(wallet, 409, 'Подтвердите кошелёк перед заявкой');
    ensure(
      data.wallet === wallet.address,
      409,
      'Кошелёк изменился. Обновите приложение и проверьте получателя',
    );
    return store.transaction(() => {
      const key = `${userId}:${data.requestId}`;
      const old = store.get('SELECT * FROM withdrawals WHERE request_key=?', key);
      if (old) {
        ensure(
          old.amount_units === amount && old.wallet === wallet.address,
          409,
          'Повторный ключ с другими данными',
        );
        return { id: old.id };
      }
      ensure(
        store.get(
          "SELECT count(*) n FROM withdrawals WHERE user_id=? AND status IN ('pending','approved')",
          userId,
        ).n < 3,
        409,
        'Можно иметь не более трёх активных заявок. Дождитесь рассмотрения',
      );
      const id = randomUUID();
      store.credit(userId, -amount, `withdraw:reserve:${id}`, 'withdraw_reserve', id, userId, now);
      store.run(
        "INSERT INTO withdrawals(id,user_id,amount_units,wallet,status,request_key,terms,created_at,updated_at) VALUES (?,?,?,?,'pending',?,?,?,?)",
        id,
        userId,
        amount,
        wallet.address,
        key,
        data.terms,
        now,
        now,
      );
      store.audit(
        userId,
        'withdraw_requested',
        { id, amountUnits: amount, wallet: wallet.address },
        now,
      );
      return { id };
    });
  }
  function reviewWithdrawal(adminId, id, data, now) {
    ensure(config.admins.has(adminId), 403, 'Доступ только администратору');
    ensure(
      ['approve', 'reject', 'paid'].includes(data.action) &&
        typeof data.note === 'string' &&
        data.note.trim().length >= 5 &&
        data.note.length <= 500,
      400,
      'Укажите действие и комментарий (5–500 символов)',
    );
    return store.transaction(() => {
      const row = store.get('SELECT * FROM withdrawals WHERE id=?', id);
      ensure(row, 404, 'Заявка не найдена');
      if (data.action === 'approve') {
        ensure(row.status === 'pending', 409, 'Заявка уже обработана');
        store.run(
          "UPDATE withdrawals SET status='approved',admin_id=?,note=?,updated_at=? WHERE id=?",
          adminId,
          data.note.trim(),
          now,
          id,
        );
      } else if (data.action === 'reject') {
        ensure(row.status === 'pending' || row.status === 'approved', 409, 'Заявка уже завершена');
        store.credit(
          row.user_id,
          row.amount_units,
          `withdraw:release:${id}`,
          'withdraw_release',
          id,
          adminId,
          now,
        );
        store.run(
          "UPDATE withdrawals SET status='rejected',admin_id=?,note=?,updated_at=? WHERE id=?",
          adminId,
          data.note.trim(),
          now,
          id,
        );
      } else {
        ensure(row.status === 'approved', 409, 'Сначала одобрите заявку');
        ensure(
          typeof data.currency === 'string' &&
            /^[A-Z0-9_-]{2,16}$/.test(data.currency) &&
            typeof data.payoutAmount === 'string' &&
            /^\d{1,15}(?:\.\d{1,9})?$/.test(data.payoutAmount) &&
            Number(data.payoutAmount) > 0,
          400,
          'Укажите валюту и фактически выплаченную сумму',
        );
        ensure(
          /^[a-fA-F0-9]{64}$/.test(data.transactionHash || ''),
          400,
          'Укажите hash транзакции ручной выплаты',
        );
        ensure(
          !store.get(
            'SELECT 1 FROM withdrawals WHERE transaction_hash=?',
            data.transactionHash.toLowerCase(),
          ),
          409,
          'Эта транзакция уже использована',
        );
        store.run(
          "UPDATE withdrawals SET status='paid',admin_id=?,note=?,payout_currency=?,payout_amount=?,transaction_hash=?,updated_at=? WHERE id=?",
          adminId,
          data.note.trim(),
          data.currency,
          data.payoutAmount,
          data.transactionHash.toLowerCase(),
          now,
          id,
        );
        if (row.amount_units >= 500000)
          store.run(
            'UPDATE users SET luck_milli=CAST(luck_milli/2 AS INTEGER) WHERE id=?',
            row.user_id,
          );
        // Reservation already debited the available balance. No second debit here.
      }
      store.audit(
        adminId,
        `withdraw_${data.action}`,
        {
          id,
          note: data.note.trim(),
          ...(data.action === 'paid'
            ? {
                currency: data.currency,
                payoutAmount: data.payoutAmount,
                transactionHash: data.transactionHash.toLowerCase(),
              }
            : {}),
        },
        now,
      );
      return { success: true };
    });
  }
  return {
    cancel,
    challenge,
    bind,
    invoice,
    prepare,
    check,
    scan,
    ingest,
    requestWithdrawal,
    reviewWithdrawal,
    publicInvoice,
  };
}
