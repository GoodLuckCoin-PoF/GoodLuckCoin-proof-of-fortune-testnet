export function tonAddress(value: string) {
  const match = /^(-?\d+):([a-fA-F0-9]{64})$/.exec(value);
  if (!match) return value;
  const bytes = new Uint8Array(36);
  bytes[0] = 0x51;
  bytes[1] = Number(match[1]) & 0xff;
  for (let index = 0; index < 32; index++)
    bytes[index + 2] = Number.parseInt(match[2].slice(index * 2, index * 2 + 2), 16);
  let crc = 0;
  for (const byte of bytes.subarray(0, 34)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  bytes[34] = crc >> 8;
  bytes[35] = crc & 0xff;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export interface Withdrawal {
  id: string;
  user_id: string;
  amount_units: number;
  wallet: string;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  note: string | null;
  payout_currency: string | null;
  payout_amount: string | null;
  transaction_hash: string | null;
  created_at: number;
}
export interface Invoice {
  id: string;
  recipient: string;
  recipientAddress: string;
  sender: string;
  nanoTon: string;
  glc: number;
  memo: string;
  expiresAt: number;
  submittedAt: number | null;
  submitted: boolean;
  cancelled: boolean;
  confirmed: boolean;
  transactionHash: string | null;
  payload: string;
}
export interface User {
  id: string;
  firstName: string;
  username: string;
  balance: number;
  balanceUnits: number;
  luckLevel: number;
  totalWins: number;
  totalLosses: number;
  totalDraws: number;
  totalWinnings: number;
  referralCode: string;
  totalReferrals: number;
  onboardingCompleted: boolean;
  roundNotificationsEnabled: boolean;
  language: 'ru' | 'en';
}
export interface State {
  user: User;
  isAdmin: boolean;
  botUsername: string;
  referralNewBonus: number;
  referralInviterBonus: number;
  wallet: string | null;
  paymentVerified: boolean;
  paymentsEnabled: boolean;
  withdrawalsEnabled: boolean;
  withdrawalMinimum: number;
  withdrawalTerms: string;
  reserved: number;
  totalWithdrawn: number;
  round: {
    active: boolean;
    id?: string;
    startAt?: number;
    endAt?: number;
    nextStartAt: number;
    serverNow: number;
    participants?: number;
    maxParticipants?: number;
    minBalance?: number;
    participating?: boolean;
  };
  tasks: { id: string; title: string; url: string; completed: boolean; reward: number }[];
  ledger: { id: number; amount: number; type: string; reference: string; timestamp: string }[];
  invoices: Invoice[];
  withdrawals: Withdrawal[];
  blocks: {
    number: number;
    round_id: string;
    hash: string;
    created_at: number;
    validators: { name: string; luckLevel: number; wallet?: string; publicKey?: string }[];
    transactions: {
      id: string;
      participant: string;
      type: 'reward' | 'participant';
      amount: number;
      timestamp: number;
      wallet: string;
    }[];
  }[];
}
export interface AdminData {
  tasks: {
    id: string;
    title: string;
    url: string;
    chatId: string;
    rewardUnits: number;
    active: number;
  }[];
  users: (User & { wallet: string | null })[];
  totalUsers: number;
  totalBalance: number;
  pendingMessages: number;
  settings: {
    minBalanceUnits: number;
    maxParticipants: number;
    referralNewUnits: number;
    referralInviterUnits: number;
    roundNotificationsEnabled: number;
  };
  rounds: { id: string; end_at: number; status: string; participants: number; winners: number }[];
  audit: { id: number; actor: string; action: string; detail: string; created_at: number }[];
  withdrawals: Withdrawal[];
}
declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData?: string;
        ready?: () => void;
        expand?: () => void;
        requestFullscreen?: () => void;
        disableVerticalSwipes?: () => void;
        setBackgroundColor?: (color: string) => void;
        setHeaderColor?: (color: string) => void;
        setBottomBarColor?: (color: string) => void;
        isFullscreen?: boolean;
        isVersionAtLeast?: (version: string) => boolean;
        safeAreaInset?: { top: number; bottom: number; left: number; right: number };
        contentSafeAreaInset?: { top: number; bottom: number; left: number; right: number };
        onEvent?: (event: string, handler: () => void) => void;
        offEvent?: (event: string, handler: () => void) => void;
        openTelegramLink?: (url: string) => void;
        HapticFeedback?: {
          impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
          selectionChanged?: () => void;
          notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
        };
        initDataUnsafe?: { user?: { id: number } };
      };
    };
  }
}
let token = '';
let login: Promise<void> | null = null;
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(route: string, body?: unknown, anonymous = false): Promise<T> {
  const response = await fetch(`/api${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(!anonymous && token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
    credentials: 'omit',
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) throw new ApiError(response.status, data.error || 'Ошибка запроса');
  return data;
}
export function authenticate() {
  if (!login)
    login = (async () => {
      // Some Telegram Desktop/Web builds provide signed tgWebAppData in the URL
      // before telegram-web-app.js exposes WebApp.initData. The server still
      // performs the full Telegram HMAC and freshness validation.
      const initData = readTelegramInitData();
      if (!initData)
        throw new Error(
          'Откройте Mini App из Telegram-бота. Вход по неподтверждённому Telegram ID запрещён.',
        );
      const digest = Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(initData))),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      try {
        const saved = JSON.parse(sessionStorage.getItem('glc-session') || 'null');
        if (
          saved?.digest === digest &&
          /^[a-f0-9]{64}$/.test(saved.token) &&
          saved.expiresAt > Date.now()
        ) {
          token = saved.token;
          return;
        }
      } catch {
        /* Storage is optional; never bypass server authentication. */
      }
      const result = await api<{ token: string; expiresAt: number }>('/auth', { initData }, true);
      token = result.token;
      try {
        sessionStorage.setItem('glc-session', JSON.stringify({ ...result, digest }));
      } catch {
        /* Webview may prohibit storage. */
      }
    })().catch((error) => {
      login = null;
      throw error;
    });
  return login;
}
export const money = (value: number, language: 'ru' | 'en' = 'ru') =>
  value.toLocaleString(language === 'ru' ? 'ru-RU' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export const luckPoints = (value: number, language: 'ru' | 'en' = 'ru') =>
  value.toLocaleString(language === 'ru' ? 'ru-RU' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });
export const date = (value: string | number, language: 'ru' | 'en' = 'ru') =>
  new Date(value).toLocaleString(language === 'ru' ? 'ru-RU' : 'en-US', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
export function units(value: string) {
  value = value.trim().replace(/^\+/, '');
  if (!/^-?\d{1,8}(?:[.,]\d{1,2})?$/.test(value))
    throw new Error('Введите сумму с точностью до 0.01 GLC');
  return Math.round(Number(value.replace(',', '.')) * 100);
}
import { readTelegramInitData } from './telegramAuth';
