import '@fontsource-variable/manrope';
import './style.css';
import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, BookOpen, Camera, ChevronDown, Clock3, FlaskConical, Gauge, LayoutDashboard, Leaf, LogIn, LogOut, Menu, Server, Settings2, Thermometer, X } from 'lucide-react';
import { Admin } from './admin';
import { Badge, Empty, ErrorNote, Header, LangTheme, Loading, useQuery } from './components';
import { Climate, Engineering, Overview, Video } from './dashboard';
import { CoolingView, HistoryView } from './history';
import { Journal } from './journal';
import { label, pages, translator } from './i18n';
import { api, ApiError, stationPath, type Lang, type Page, type Session, type Station, type Summary } from './types';

const nav = {
  overview:LayoutDashboard, climate:Thermometer, cooling:Gauge, engineering:Activity,
  video:Camera, history:Clock3, journal:BookOpen, admin:Settings2
};
const readPage=():Page=>{
  const id=window.location.hash.slice(1);
  return Object.prototype.hasOwnProperty.call(nav,id) ? id as Page : 'overview';
};
function Brand() {
  return <div className="brand"><span className="brand-mark"><Leaf size={24} strokeWidth={2}/></span><div><strong>TAIGA</strong><small>OBSERVATORY</small></div></div>;
}

function App() {
  const [lang,setLang] = useState<Lang>(()=>localStorage.getItem('taiga.lang')==='en'?'en':'ru');
  const [dark,setDark] = useState(()=>localStorage.getItem('taiga.theme')==='dark');
  const [session,setSession] = useState<Session | null>();
  const [sessionError,setSessionError] = useState<string>();
  const [page,setPage] = useState<Page>(readPage);
  const [stationId,setStationId] = useState(()=>localStorage.getItem('taiga.station') ?? '');
  const [refresh,setRefresh] = useState(0);
  const [menu,setMenu] = useState(false);
  const t=translator(lang);
  const controls={lang,setLang,dark,toggleTheme:()=>setDark(x=>!x)};
  const info=useQuery<{demo:boolean}>('/info');
  const stationQuery=useQuery<Station[]>(session ? '/stations' : undefined,refresh,30000,session);
  const stations=stationQuery?.data ?? [];
  const station=stations.find(s=>s.id===stationId) ?? stations[0];
  const url=station ? stationPath(station.id) : '';
  const summaryQuery=useQuery<Summary>(station ? url+'/summary' : undefined,refresh,12000,session);
  const summary=summaryQuery?.data;
  const isAdmin=session?.role==='admin';
  const canWrite=!!session && !session.demo;
  const reload=()=>setRefresh(i=>i+1);
  const selectStation=(id:string)=>{setStationId(id);localStorage.setItem('taiga.station',id);};
  function go(p:Page) {
    if(p!==page) window.location.hash=p;
    setPage(p);setMenu(false);window.scrollTo(0,0);
  }
  useEffect(()=>{
    document.documentElement.lang=lang;
    document.documentElement.dataset.theme=dark?'dark':'light';
    localStorage.setItem('taiga.lang',lang);localStorage.setItem('taiga.theme',dark?'dark':'light');
  },[lang,dark]);
  useEffect(()=>{
    const update=()=>{setPage(readPage());setMenu(false);window.scrollTo(0,0);};
    window.addEventListener('hashchange',update);
    return ()=>window.removeEventListener('hashchange',update);
  },[]);
  useEffect(()=>{
    api<Session>('/auth/me').then(setSession).catch(err=>{
      if (!(err instanceof ApiError) || err.status!==401) setSessionError(err instanceof ApiError ? err.code : 'network');
      setSession(null);
    });
  },[]);
  useEffect(()=>{
    if (stationQuery?.error==='401' || summaryQuery?.error==='401') setSession(null);
  },[stationQuery?.error,summaryQuery?.error]);
  useEffect(()=>{
    document.title=t(...pages[page])+' · Taiga Observatory';
  },[lang,page,t]);

  async function signout() {
    try { await api('/auth/logout','POST'); }
    catch (err) {
      if (!(err instanceof ApiError) || err.status!==401) {
        setSessionError(err instanceof ApiError ? err.code : 'network');return;
      }
    }
    setSessionError(undefined);setSession(null);go('overview');
  }
  if (session===undefined) return <div className="app-loading"><Loading t={t}/></div>;
  if (!session) return <Login lang={lang} features={info?.data} controls={controls} initialError={sessionError??info?.error} onSession={next=>{
    setSessionError(undefined);setSession(next);go('overview');if(next.demo)selectStation('demo');reload();
  }}/>;

  const props=summary ? {t,lang,data:summary,url,go,refresh:reload} : undefined;
  const views=props ? {
    overview:<Overview {...props}/>, climate:<Climate {...props}/>, cooling:<CoolingView {...props}/>,
    engineering:<Engineering {...props}/>, video:<Video {...props} canEdit={!!isAdmin}/>, history:<HistoryView {...props}/>,
    journal:<Journal {...props} canWrite={canWrite}/>
  } : undefined;
  return <div className="shell">
    <a className="skip" href="#main-content" onClick={e=>{ e.preventDefault();document.getElementById('main-content')?.focus(); }}>{t('К содержанию','Skip to content')}</a>
    {menu && <button className="menu-scrim" type="button" onClick={()=>setMenu(false)} aria-label={t('Закрыть меню','Close menu')}/>}
    <aside className={'sidebar '+(menu?'open':'')}><div className="sidebar-brand"><Brand/><button className="icon-btn mobile-close" onClick={()=>setMenu(false)} type="button" aria-label={t('Закрыть меню','Close menu')}><X size={20}/></button></div>
      <div className="sidebar-contents">
        <nav aria-label={t('Основное меню','Main navigation')}>
          <div className="nav-caption">{t('МОНИТОРИНГ','MONITORING')}</div>
          {(Object.keys(nav) as Page[]).filter(p=>!['journal','admin'].includes(p)).map(p=>{
            const Icon=nav[p];
            return <a className={p===page?'active':''} href={'#'+p} data-page={p} key={p} aria-current={p===page?'page':undefined} onClick={e=>{e.preventDefault();go(p);}}><Icon size={18}/>{t(...pages[p])}</a>;
          })}
          <div className="nav-caption secondary">{t('СТАНЦИЯ','STATION')}</div>
          <a data-page="journal" className={page==='journal'?'active':''} href="#journal" aria-current={page==='journal'?'page':undefined} onClick={e=>{e.preventDefault();go('journal');}}><BookOpen size={18}/>{t(...pages.journal)}</a>
          {isAdmin && <a data-page="admin" className={page==='admin'?'active':''} href="#admin" aria-current={page==='admin'?'page':undefined} onClick={e=>{e.preventDefault();go('admin');}}><Settings2 size={18}/>{t(...pages.admin)}</a>}
        </nav>
      </div>
      <div className="sidebar-footer">
        <div className="sidebar-session"><span>{session.demo ? <FlaskConical size={17}/> : session.username.slice(0,1).toUpperCase()}</span><div>
          <strong>{session.demo ? t('Демо-наблюдатель','Demo observer') : session.username}</strong><small>{session.demo ? t('Доступ к симулятору','Simulator access') : label(t,session.role)}</small></div>
          <button type="button" onClick={signout} title={session.demo?t('Войти','Sign in'):t('Выйти','Sign out')} aria-label={session.demo?t('Войти','Sign in'):t('Выйти','Sign out')}>{session.demo ? <LogIn size={18}/> : <LogOut size={18}/>}</button></div>
      </div>
    </aside>
    <div className="app-main">
      <header className="topbar"><div className="topbar-leading"><button type="button" className="icon-btn burger" aria-expanded={menu} onClick={()=>setMenu(!menu)} aria-label={t('Открыть меню','Open menu')}><Menu size={22}/></button>
        <div className="topbar-station"><Server size={17}/><label><span className="sr-only">{t('Станция','Station')}</span>
          <select aria-label={t('Станция','Station')} value={station?.id??''} onChange={e=>selectStation(e.target.value)}>
            {!station && <option value="">{t('Нет станций','No stations')}</option>}
            {stations.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label><ChevronDown size={14} className="station-chevron"/></div>
        {station?.demo && <span className="topbar-demo"><Badge mood="warn" text={t('Демо-данные','Demo data')}/></span>}</div>
        <LangTheme {...controls}/></header>
      <main className="content" id="main-content" tabIndex={-1}>
        <ErrorNote error={sessionError??stationQuery?.error??summaryQuery?.error} t={t}/>
        {page==='admin' ? isAdmin ? <Admin t={t} lang={lang} station={station} summary={summary} stations={stations} selectStation={selectStation} reload={reload}/> :
          <><Header title={t(...pages.admin)} subtitle={t('Требуется роль администратора.','Administrator access required.')}/><Empty title={t('Доступ ограничен','Access restricted')}/></> :
          views ? <div className="view-stack" key={station?.id+'-'+page}>{views[page]}</div> :
          stationQuery?.data?.length===0 ? <><Header title={t(...pages[page])} subtitle={t('Для начала нужна станция наблюдения.','Register a station to get started.')}/>
            <Empty title={t('Нет станций','No stations')} icon={<Server size={24}/>}/>
            {isAdmin && <button className="btn primary" type="button" onClick={()=>go('admin')}>{t('Открыть администрирование','Open Administration')}</button>}</> :
          !summaryQuery?.error && !stationQuery?.error && <Loading t={t}/>}
        <footer className="content-footer"><Leaf size={15}/> Taiga Observatory <span>·</span> {t('Мониторинг экосистемы','Ecosystem monitoring')}</footer>
      </main>
    </div>
  </div>;
}

function Login({lang,features,controls,initialError,onSession}:{
  lang:Lang; features?:{demo:boolean}; controls:Parameters<typeof LangTheme>[0]; initialError?:string; onSession:(session:Session)=>void
}) {
  const t=translator(lang);
  const [error,setError]=useState<string>();
  const [busy,setBusy]=useState(false);
  async function enter(route:string,body?:unknown) {
    setBusy(true);setError(undefined);
    try { onSession(await api<Session>(route,'POST',body)); }
    catch (err) {setError(err instanceof ApiError ? err.code : 'network');}
    finally {setBusy(false);}
  }
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    void enter('/auth/login',{username:String(f.get('username')).trim(),password:f.get('password')});
  }
  return <div className="login-page">
    <div className="login-visual"><Brand/><div><span className="hero-label"><Leaf size={16}/> TAIGA OBSERVATORY</span><h1>{t('Болотная экосистема','Bog ecosystem')}</h1><p>{t('Локальная станция наблюдения','Local observation station')}</p></div></div>
    <div className="login-main"><div className="login-toolbar"><Brand/><LangTheme {...controls}/></div>
      <section className="login-card"><span className="metric-icon large"><Leaf size={26}/></span><h2>{t('Вход в Taiga','Sign in to Taiga')}</h2>
      <p>{t('Войдите, чтобы просматривать данные своей станции.','Sign in to view your station data.')}</p>
      <form className="stack" onSubmit={submit}>
        <label>{t('Имя пользователя','Username')}<input name="username" required maxLength={48} autoComplete="username"/></label>
        <label>{t('Пароль','Password')}<input name="password" type="password" required maxLength={256} autoComplete="current-password"/></label>
        <ErrorNote error={error??initialError} t={t}/>
        <button className="btn primary" disabled={busy}><LogIn size={17}/>{t('Войти','Sign in')}</button>
      </form>
      {features?.demo && <button className="btn demo-entry" type="button" onClick={()=>enter('/auth/demo')} disabled={busy}><FlaskConical size={17}/>{t('Открыть демо-станцию','Open demo station')}</button>}
      </section>
    </div>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
