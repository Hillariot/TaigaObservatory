import { useState, type FormEvent } from 'react';
import { BookOpen, CalendarDays, Camera, Plus, Sprout, X } from 'lucide-react';
import { Badge, Empty, ErrorNote, Header, Loading, Panel, useQuery } from './components';
import { categories, categoryName, display, time } from './i18n';
import { api, ApiError, type Observation } from './types';
import type { ViewProps } from './dashboard';

export function Journal({t,lang,data,url,canWrite}:ViewProps & {canWrite:boolean}) {
  const [form,setForm]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState<string>();
  const [rev,setRev]=useState(0);
  const [before,setBefore]=useState<string>();
  const [photo,setPhoto]=useState<string>();
  const result=useQuery<Observation[]>(url+'/observations'+(before?'?before='+encodeURIComponent(before):''),rev);
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body=new FormData(e.currentTarget);
    const date=String(body.get('at') ?? '');
    if (date) body.set('at',new Date(date).toISOString());
    for (const [key,value] of body) if (value instanceof File && !value.size) body.delete(key);
    setSaving(true);setError(undefined);
    try { await api(url+'/observations','POST',body); setForm(false);setBefore(undefined);setRev(x=>x+1); }
    catch (err) {setError(err instanceof ApiError ? err.code : 'network');}
    finally {setSaving(false);}
  }
  return <><Header title={t('Журнал наблюдений','Observation journal')} subtitle={t('Биологические наблюдения и события в работе станции.','Biological observations and station events.')}
    action={canWrite && <button className="btn primary" type="button" onClick={()=>{setForm(!form);setError(undefined);}}><Plus size={17}/>{t('Добавить запись','Add entry')}</button>}/>
    {form && <Panel title={t('Новая запись','New entry')} action={<button className="mini-btn" type="button" onClick={()=>setForm(false)} aria-label={t('Закрыть','Close')}><X size={17}/></button>}>
      <form className="panel-body form-grid" onSubmit={save}>
        <label>{t('Заголовок','Title')}<input name="title" maxLength={160} required autoFocus/></label>
        <label>{t('Категория','Category')}<select name="category">{Object.entries(categories).map(([id,name])=><option key={id} value={id}>{t(...name)}</option>)}</select></label>
        <label>{t('Дата и время','Date and time')}<input name="at" type="datetime-local"/></label>
        <label>{t('Фотографии','Photos')}<input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple/><small>{t('До 4 файлов · 8 МБ суммарно','Up to 4 files · 8 MB total')}</small></label>
        <label className="full">{t('Заметка','Notes')}<textarea name="notes" maxLength={6000} rows={4}/></label>
        <div className="full"><ErrorNote error={error} t={t}/><button className="btn primary" disabled={saving}>{saving ? t('Сохранение…','Saving…') : t('Сохранить','Save')}</button></div>
      </form>
    </Panel>}
    <ErrorNote error={result?.error} t={t}/>
    {!result && <Loading t={t}/>}
    {result?.data?.length===0 && <Panel title={t('Записи','Entries')}><Empty icon={<BookOpen size={24}/>} title={t('Записей пока нет','No entries yet')}/></Panel>}
    {result?.data && result.data.length>0 && <section className="journal-list" aria-label={t('Записи','Entries')}>{result.data.map(entry=>
      <article className="panel journal-entry" key={entry.id}><span className="metric-icon large"><Sprout size={24}/></span><div className="journal-content">
        <div className="journal-meta"><Badge text={categoryName(t,entry.category)} mood="good"/><span><CalendarDays size={15}/>{time(entry.at,lang)}</span></div>
        <h2>{display(t,entry.title,data.station.demo)}</h2>
        <p>{display(t,entry.notes,data.station.demo)}</p>
        <small>{entry.author}</small>
        {!!entry.photoIds.length && <div className="journal-photos">{entry.photoIds.map(id=>{
          const src='/api'+url+'/photos/'+id;
          return <button type="button" key={id} onClick={()=>setPhoto(src)} aria-label={t('Открыть фотографию','Open photo')}><img src={src} alt={t('Приложенная фотография','Attached photo')} loading="lazy"/><Camera size={16}/></button>;
        })}</div>}
      </div></article>)}</section>}
    <div className="button-row">
      {before && <button className="btn" type="button" onClick={()=>setBefore(undefined)}>{t('Последние записи','Most recent entries')}</button>}
      {result?.data?.length===100 && <button className="btn" type="button" onClick={()=>setBefore(result.data!.at(-1)?.at)}>{t('Более ранние','Earlier entries')}</button>}
    </div>
    {photo && <div className="lightbox" role="dialog" aria-modal="true" aria-label={t('Фотография','Photo')} onClick={()=>setPhoto(undefined)} onKeyDown={e=>{if(e.key==='Escape')setPhoto(undefined);}}>
      <button className="icon-btn" type="button" autoFocus aria-label={t('Закрыть','Close')}><X size={23}/></button><img src={photo} alt={t('Фотография наблюдения','Observation photo')}/>
    </div>}
  </>;
}
