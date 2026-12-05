import { useEffect, useState, type ReactNode } from 'react';
import { Activity, CircleAlert, LoaderCircle } from 'lucide-react';
import { api, ApiError, type Lang } from './types';
import { label, message, type T } from './i18n';

export function useQuery<T>(url: string | undefined, refresh = 0, interval = 0, scope?: unknown) {
  const [result, setResult] = useState<{ url: string; scope?: unknown; data?: T; error?: string }>();
  useEffect(() => {
    if (!url) return;
    let controller: AbortController | undefined;
    const run = () => {
      controller?.abort();
      controller = new AbortController();
      api<T>(url, 'GET', undefined, controller.signal).then(data => setResult({ url, scope, data })).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setResult(previous => ({ url, scope, data: previous?.url === url && previous.scope === scope ? previous.data : undefined, error: error instanceof ApiError ? error.code : 'network' }));
      });
    };
    run();
    const timer = interval ? window.setInterval(run,interval) : undefined;
    return () => { controller?.abort(); window.clearInterval(timer); };
  },[url,refresh,interval,scope]);
  return result?.url === url && result?.scope === scope ? result : undefined;
}

export function Header({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1><p>{subtitle}</p></div>{action}</header>;
}
export function Panel({ title, detail, action, children, className = '' }: { title: string; detail?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={'panel ' + className}><header className="panel-heading"><div><h2>{title}</h2>{detail && <p>{detail}</p>}</div>{action}</header>{children}</section>;
}
export function Empty({ text, title, icon = <Activity size={25}/> }: { title: string; text?: string; icon?: ReactNode }) {
  return <div className="empty"><span className="empty-icon">{icon}</span><strong>{title}</strong>{text && <p>{text}</p>}</div>;
}
export function ErrorNote({ error, t }: { error?: string; t: T }) {
  return error ? <div className="notice error" role="alert"><CircleAlert size={18}/>{message(t,error)}</div> : null;
}
export function Loading({ t }: { t: T }) {
  return <div className="loading" role="status"><LoaderCircle size={21}/>{t('Загрузка…','Loading…')}</div>;
}
export function Badge({ text, mood, dot = false }: { text: string; mood?: 'good' | 'warn' | 'bad' | 'muted'; dot?: boolean }) {
  return <span className={'badge ' + (mood ?? 'muted')}>{dot && <i/>}{text}</span>;
}
export function ReadingBadge({ status, t }: { status: string; t: T }) {
  return <Badge text={label(t,status)} mood={status === 'ok' || status === 'on' ? 'good' : status === 'stale' || status === 'range' ? 'warn' : status === 'error' ? 'bad' : 'muted'} dot/>;
}
export function LangTheme({ lang, setLang, dark, toggleTheme }: { lang: Lang; setLang: (lang: Lang) => void; dark: boolean; toggleTheme: () => void }) {
  const t = (ru: string,en: string) => lang === 'ru' ? ru : en;
  return <div className="utility-actions"><button type="button" className="icon-btn theme-button" onClick={toggleTheme} title={t('Переключить тему','Switch theme')} aria-label={t('Переключить тему','Switch theme')}>{dark ? '☀' : '☾'}</button>
    <button type="button" className="icon-btn language-button" onClick={() => setLang(lang === 'ru' ? 'en' : 'ru')} aria-label={t('Переключить на английский','Switch to Russian')}>{lang.toUpperCase()}</button></div>;
}
