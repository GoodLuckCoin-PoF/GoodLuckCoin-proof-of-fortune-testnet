import {useRef,useState} from 'react';
import {Home,Trophy,Layers,MoreHorizontal,ShieldCheck,Wallet as WalletIcon} from 'lucide-react';
import {TonConnectButton,useTonWallet} from '@tonconnect/ui-react';
import {Logo} from './Logo';
import {VrfStage} from './VrfStage';
import {useTelegramViewport} from './telegramViewport';
import {useButtonHaptics} from './haptics';
import './stage1-app.css';

const pages=[{id:'home',name:'Главная',icon:Home},{id:'rewards',name:'Награды',icon:Trophy},{id:'blocks',name:'Блоки',icon:Layers},{id:'more',name:'Ещё',icon:MoreHorizontal}] as const;
type Page=typeof pages[number]['id'];
function BalancePreview(){return <section className="card balance">
 <div className="balance-main"><div><h2 className="balance-label">Доступный баланс</h2><p className="balance-amount">— <span>GLC</span></p></div><span className="coin-disc"><Logo size={24}/></span></div>
 <div className="luck-panel"><div className="row"><div><small className="luck-label">Уровень удачи</small><strong className="luck-value">— <small>/ 3 пункта</small></strong></div><div className="chance"><small>Luck Level</small><strong>Этап 2</strong></div></div><p className="muted">Баланс и Luck Level пока не перенесены.</p></div>
 </section>}
export function Stage1App(){
 useTelegramViewport();useButtonHaptics();
 const [page,setPage]=useState<Page>('home');
 const [negativeTest,setNegativeTest]=useState(false);
 const wallet=useTonWallet();
 const vrf=useRef<HTMLDivElement>(null);
 function navigate(next:Page){setPage(next);window.scrollTo(0,0)}
 function openVrf(){setPage('home');requestAnimationFrame(()=>vrf.current?.scrollIntoView({block:'start',behavior:'auto'}))}
 return <div className="stage1-shell">
  <header className="header"><div className="brand"><Logo size={40}/><div className="brand-copy"><h1>GoodLuckCoin</h1><small>Proof of Fortune</small></div></div></header>
  <main className="container">
   <div className="stage1-banner"><ShieldCheck size={18} aria-hidden="true"/><div><strong>Этап 1 · TON Testnet</strong><small>Проверка VRF в блокчейне. Реальные средства и награды отключены.</small></div></div>
   <div hidden={page!=='home'}>
    <div className="home-grid">
     <section className="card stack wallet-card"><div className="row"><h2>TON-кошелёк</h2><WalletIcon size={20}/></div><p className="muted">{wallet?.account.chain==='-3'?'Тестовый кошелёк подключён':wallet?'Переключите кошелёк на Testnet.':'Подключите отдельный тестовый кошелёк.'}</p><TonConnectButton/></section>
     <BalancePreview/>
     <section className="card stack round-card"><div className="row"><h2>Ежедневный розыгрыш</h2></div><p className="round-intro">Испытайте новую on-chain проверку Proof of Fortune.</p><div className="round-info"><div><small>Раунды</small><strong>Тестовая заявка VRF</strong></div><div><small>Награды</small><strong>Отключены до этапа 2</strong></div></div><button onClick={openVrf}>Участвовать в тестовом раунде</button><p className="muted">Проверка выполняется в TON Testnet. Победители пока не определяются.</p></section>
     <div ref={vrf} className="stage1-vrf-anchor"><VrfStage key={negativeTest?"negative":"normal"} embedded negativeTest={negativeTest}/></div>
    </div>
   </div>
   {page==='rewards'&&<div className="stack"><BalancePreview/><section className="card stack"><h2>Награды и вывод</h2><p>Начисление GLC, Luck Level и вывод от 5000 GLC будут подключены на этапе 2.</p><button disabled>Вывод недоступен</button></section></div>}
   {page==='blocks'&&<section className="card stack chain-card"><h1>Цепочка блоков</h1><p>На первом этапе доступна проверка VRF-попытки в TON. Формирование блоков GLC, выбор лидера и публикация цепочки — этап 2.</p><button onClick={openVrf}>Открыть проверку VRF</button></section>}
   {page==='more'&&<div className="stack"><section className="card stack"><h2>GoodLuckCoin</h2><p>Proof of Fortune — проверяемая случайность на TON.</p><p className="muted">Тестовая версия. Рефералы, задания, уведомления и перенос аккаунтов пока отключены.</p></section><section className="card stack"><h2>Проверка результата</h2><p>В тестовом раунде доступны публичный ключ, seed, VRF proof, output и ссылка на TON Explorer.</p><button onClick={openVrf}>Открыть проверку VRF</button></section><section className="card stack"><h2>Контроль качества · Testnet</h2><p>Отдельная попытка с заведомо неверным VRF output. Не влияет на обычные раунды.</p><button className="secondary" onClick={()=>{setNegativeTest(!negativeTest);openVrf()}}>{negativeTest?"Вернуться к обычному VRF":"Запустить отрицательный тест"}</button></section></div>}
  </main>
  <nav className="navigation" aria-label="Основная навигация">{pages.map(({id,name,icon:Icon})=><button key={id} type="button" aria-current={page===id?'page':undefined} onClick={()=>navigate(id)}><Icon size={21}/><span>{name}</span></button>)}</nav>
 </div>
}
