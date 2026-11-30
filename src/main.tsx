import './polyfills';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { TonConnectUIProvider, THEME } from '@tonconnect/ui-react';
import { App } from './App';
import { Stage1App } from './Stage1App';
import { Stage2App } from './Stage2App';
const stage2 = import.meta.env.VITE_GLC_STAGE2 === 'true';
const stage1 = import.meta.env.VITE_GLC_STAGE1 === 'true';
const bot = import.meta.env.VITE_GLC_BOT_USERNAME;
import './style.css';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <TonConnectUIProvider
      manifestUrl={`${window.location.origin}/tonconnect-manifest.json`}
      analytics={{ mode: 'off' }}
      language="ru"
      uiPreferences={{ theme: THEME.DARK, borderRadius: 'm' }}
      actionsConfiguration={(stage1 || stage2) ? (bot ? {twaReturnUrl: `https://t.me/${bot}`} : {}) : { twaReturnUrl: 'https://t.me/GoodLuckCoin_appbot' }}
    >
      {stage2 ? <Stage2App /> : stage1 ? <Stage1App /> : <App />}
    </TonConnectUIProvider>
  </React.StrictMode>,
);
