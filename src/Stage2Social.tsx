import {useEffect,useState,useRef,useCallback} from 'react';
import {t,localizeMessage,type Language} from './i18n';
import {readTelegramInitData} from './telegramAuth';

type Social={notificationTest?:{status:string;last:number}|null;
 name:string;
 link:string;
 invited:number;
 notify:boolean;
 language:Language;
 onboarded:boolean;
 tasks:{id:string;title:string;url:string;completed:boolean}[];
 session?:string;wallet?:string|null;walletChallenge?:string;adminRole?:'owner'|'viewer'|null;
};

let loginPromise:Promise<{data:Social;session:string}>|null=null;
let loginRaw='';

async function call(body:object):Promise<Social>{
 const r=await fetch('/api/social',{
  method:'POST',
  headers:{'Content-Type':'application/json'},
  body:JSON.stringify(body),
  cache:'no-store',
  signal:AbortSignal.timeout((body as {action?:string}).action==='wallet_bind'?90000:15000)
 });

 const d=await r.json();
 if(!r.ok)throw Error(d.error||'Ошибка запроса');
 return d;
}

async function connect(raw:string){
 if(!raw)throw Error('Откройте приложение через Telegram.');

 if(loginRaw===raw&&loginPromise)
  return loginPromise.then(async x=>({
   data:await call({action:'state',session:x.session}),
   session:x.session
  }));

 loginRaw=raw;

 loginPromise=(async()=>{
  const bytes=new Uint8Array(
   await crypto.subtle.digest(
    'SHA-256',new TextEncoder().encode(raw)
   )
  );

  const key='glc-social:'+Array.from(
   bytes,b=>b.toString(16).padStart(2,'0')
  ).join('');

  let session='';

  try{session=sessionStorage.getItem(key)||''}catch{}

  if(session){
   try{
    return {
     data:await call({action:'state',session}),
     session
    }
   }catch{
    try{sessionStorage.removeItem(key)}catch{}
   }
  }

  const data=await call({
   action:'login',initData:raw
  });

  session=data.session||'';

  if(!session)throw Error('Не удалось авторизоваться.');

  try{sessionStorage.setItem(key,session)}catch{}

  return {data,session};
 })().catch(e=>{
  loginPromise=null;
  throw e
 });

 return loginPromise;
}

export function useStage2Social(){
 const [data,setData]=useState<Social|null>(null);
 const [err,setErr]=useState('');
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);

 const refresh=useCallback(async()=>{
  if(lock.current)return;
  lock.current=true;
  setBusy(true);

  try{
   const x=await connect(readTelegramInitData());
   setData(x.data);
   setErr('');
  }catch(e){
   setErr(String((e as Error).message));
  }finally{
   lock.current=false;
   setBusy(false);
  }
 },[]);

 useEffect(()=>{
  void refresh();

  const wake=()=>{
   if(!document.hidden)void refresh()
  };

  const timer=setInterval(wake,15000);

  window.addEventListener('focus',wake);

  return ()=>{
   clearInterval(timer);
   window.removeEventListener('focus',wake);
  }
 },[refresh]);

 async function update(action:object){
  // GLC wallet proof queue: do not discard a signed proof during a background refresh.
  const name=(action as {action?:string}).action;
  if(name==='wallet_bind'||name==='wallet_challenge'){
   const deadline=Date.now()+30000;
   while(lock.current&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
  }
  if(lock.current||!data)return;

  lock.current=true;
  setBusy(true);

  try{
   const {session}=await connect(readTelegramInitData());
   const next=await call({...action,session});

   setData(next);
   setErr('');
   loginPromise=Promise.resolve({data:next,session});return next;
  }catch(e){
   setErr(String((e as Error).message));
  }finally{
   lock.current=false;
   setBusy(false);
  }
 }

 return {data,err,busy,refresh,update};
}

type Props={
 profile:ReturnType<typeof useStage2Social>;
 language:Language;
 changeLanguage:(next:Language)=>Promise<void>;
 onTutorial:()=>void;
};

export function Stage2Social({
 profile,language,changeLanguage,onTutorial
}:Props){
 const {data,err,busy,update,refresh}=profile;
 const [notice,setNotice]=useState('');

 const tr=(text:string)=>t(language,text);
 const support=import.meta.env.VITE_GLC_SUPPORT_USERNAME?.trim().replace(/^@/,'');

 const run=async(fn:()=>Promise<void>)=>{
  try{await fn()}catch(e){setNotice(String(e))}
 };

 if(!data)return <section className="card stack">
  <h2>{tr('Ваш профиль')}</h2>
  <p>{localizeMessage(language,err)||tr('Загрузка...')}</p>
  <button disabled={busy} onClick={()=>void refresh()}>
   {tr('Обновить данные')}
  </button>
 </section>;

 const referral=data.link;

 return <>
 <section className="card stack">
  <h2>{tr('Ваш профиль')}</h2>
  <strong>{data.name}</strong>
  {err&&<p role="alert">{localizeMessage(language,err)}</p>}
  {notice&&<p role="status">{localizeMessage(language,notice)}</p>}
 </section>
             <section className="card stack">
              <h1>{tr('Пригласить друзей')}</h1>
              <p>
 {language==='ru'
 ?'Приглашения учитываются. Выплаты реферальных бонусов пока отключены.'
 :'Invitations are recorded. Referral payouts are disabled for now.'}
              </p>
              <p>
                {tr('Приглашено')}: <strong>{data.invited}</strong>
              </p>
              <label>
                {tr('Ваша ссылка')}
                <input readOnly value={referral} onFocus={(e) => e.target.select()} />
              </label>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await navigator.clipboard.writeText(referral);
                    setNotice('Ссылка скопирована');
                  })
                }
              >
                {tr('Скопировать ссылку')}
              </button>
              <a
                className="button secondary"
                href={`https://t.me/share/url?url=${encodeURIComponent(referral)}&text=${encodeURIComponent(tr('Присоединяйся к GoodLuckCoin — Proof-of-Fortune'))}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {tr('Поделиться в Telegram')}
              </a>
            </section>
            <section className="card stack">
              <h2>GoodLuckCoin</h2>
              <p>
                {language === 'ru'
                  ? 'Proof of Fortune. Тестовые раунды, уровень удачи и награды GLC.'
                  : 'Proof of Fortune. Testnet rounds, Luck Level and GLC rewards.'}
              </p>
              <a
                className="button secondary"
                href={language === 'ru' ? 'https://goodluckcoin.ru' : 'https://goodluckcoin.ru/en'}
                target="_blank"
                rel="noopener noreferrer"
              >
                {language === 'ru' ? 'О проекте' : 'About the project'}
              </a>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  onTutorial();
                }}
              >
                {language === 'ru' ? 'Пройти обучение снова' : 'View tutorial again'}
              </button>
{support&&/^[A-Za-z0-9_]{5,32}$/.test(support)
 ?<a className="button secondary" href={'https://t.me/'+support}
 target="_blank" rel="noopener noreferrer">{tr('Поддержка')}</a>
 :<p className="muted">{language==='ru'
 ?'Контакт поддержки пока не указан'
 :'Support contact not configured'}</p>}

            </section>
            <section className="card stack language-card">
              <h2>{tr('Уведомления')}</h2>
              <p>
                {language === 'ru'
                  ? 'Получать сообщение в Telegram при начале нового раунда.'
                  : 'Receive a Telegram message when a new round starts.'}
              </p>
              <button
                className={data.notify ? '' : 'secondary'}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await update({action:'notify',
                      enabled: !data.notify,
                    });
                    await refresh();
                  })
                }
              >
                {data.notify
                  ? tr('Отключить уведомления')
                  : tr('Включить уведомления')}
              </button>
              <button className="secondary" disabled={busy||!data.notify} onClick={()=>void update({action:'notification_test'})}>{language==='ru'?'Отправить тестовое уведомление':'Send test notification'}</button>
 {data.notificationTest&&<small role="status">{language==='ru'?'Последняя проверка: ':'Last test: '}{data.notificationTest.status==='accepted'?(language==='ru'?'Telegram принял сообщение':'Telegram accepted message'):data.notificationTest.status==='blocked'?(language==='ru'?'Бот заблокирован':'Bot blocked'):(language==='ru'?'Доставка не подтверждена':'Delivery unconfirmed')}</small>}
 </section>
            <section className="card stack language-card">
              <h2>{tr('Язык')}</h2>
              <div className="language-options">
                <button
                  className={language === 'ru' ? '' : 'secondary'}
                  disabled={busy}
                  onClick={() => void run(() => changeLanguage('ru'))}
                >
                  🇷🇺 Русский
                </button>
                <button
                  className={language === 'en' ? '' : 'secondary'}
                  disabled={busy}
                  onClick={() => void run(() => changeLanguage('en'))}
                >
                  🇬🇧 English
                </button>
              </div>
            </section>

 </>;
}

export function Stage2Tasks({
 profile,language
}:{
 profile:ReturnType<typeof useStage2Social>;
 language:Language
}){
 const {data,busy,update}=profile;
 const tr=(text:string)=>t(language,text);
 const run=async(fn:()=>Promise<void>)=>{await fn()};

 if(!data)return null;

 return <>
             {data.tasks.length > 0 && (
              <section className="card stack tasks-card">
                <div className="row">
                  <h2>{tr('Задания')}</h2>
                  <span className="badge">
                    {data.tasks.filter((t) => t.completed).length}/{data.tasks.length}
                  </span>
                </div>
                {data.tasks.map((task) => (
                  <div className="inset stack" key={task.id}>
                    <strong>{t(language,task.title)}</strong>
                    <p>
                      {language==='ru'?'Начисление токенов пока отключено':'Token rewards are disabled for now'}
                    </p>
                    <div className="actions">
                      <a
                        className="button secondary"
                        href={task.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {tr('Открыть сообщество')}
                      </a>
                      <button
                        disabled={busy || task.completed}
                        onClick={() =>
                          void run(async () => {
                            await update({action:'claim_task',taskId:task.id});
                          })
                        }
                      >
                        {task.completed ? tr('Выполнено') : tr('Проверить подписку')}
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}

 {profile.err&&<p role="alert">{localizeMessage(language,profile.err)}</p>}
 </>;
}

// Admin responses are separate from the cached public social profile.
export async function requestAdminOverview(params:{query:string;offset:number;payoutOffset:number}){
 const login=await loginPromise;
 if(!login?.session)throw Error('Telegram session unavailable. Reopen the Mini App.');
 const res=await fetch('/api/social',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...params,vault:import.meta.env.VITE_GLC_STAGE25_VAULT,action:'admin_overview',session:login.session}),cache:'no-store',signal:AbortSignal.timeout(45000)});
 if(!res.ok)throw Error(res.status===401||res.status===403?'Нет доступа: проверьте Telegram ID и подтверждённый кошелёк администратора.':'Данные админки временно недоступны. Повторите позже.');
 const result=await res.json();
 if(!result?.adminOverview)throw Error('Некорректный ответ админки');
 return result;
}
