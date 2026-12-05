import { useMemo, useState, type FormEvent } from 'react';
import { CalendarRange, Download, Droplets, Gauge, Thermometer, Waves, Zap } from 'lucide-react';
import { Empty, ErrorNote, Header, Loading, Panel, useQuery } from './components';
import { TrendChart } from './chart';
import { Metric, type ViewProps } from './dashboard';
import { display, fmt, label, unit, type T } from './i18n';
import type { CoolingHistory, Daily, History, Series } from './types';

const ranges = [['1h','1 ч','1 h',1],['24h','24 ч','24 h',24],['7d','Неделя','Week',168],['30d','Месяц','Month',720],['1y','Год','Year',8760]] as const;
function initialRange(hours: number): [string,string] {
  const end=Date.now();
  return [new Date(end-hours*3600000).toISOString(), new Date(end+1000).toISOString()];
}
function localInput(date: string) {
  const d = new Date(date);
  return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
function useRange() {
  const [period,setPeriod]=useState('24h');
  const [range,setRange]=useState(()=>initialRange(24));
  const [bucket,setBucket]=useState('auto');
  const [draft,setDraft]=useState(() => range.map(localInput));
  const [invalid,setInvalid]=useState(false);
  const query = new URLSearchParams({ from:range[0], to:range[1], bucket });
  return {period,setPeriod,range,setRange,bucket,setBucket,draft,setDraft,invalid,setInvalid,query};
}
type RangeState=ReturnType<typeof useRange>;

function RangeControl({ settings:s,t,children }: { settings:RangeState; t:T; children?: React.ReactNode }) {
  function apply(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const [from,to]=s.draft.map(value=>new Date(value));
    if (!(+from < +to)) { s.setInvalid(true); return; }
    s.setRange([from.toISOString(),to.toISOString()]);s.setInvalid(false);
  }
  return <section className="range-panel panel"><div className="range-row">
    <div className="segmented" aria-label={t('Период','Period')}>
      {ranges.map(([key,ru,en,hours])=><button type="button" aria-pressed={key===s.period} key={key} onClick={()=>{
        const next=initialRange(hours);s.setRange(next);s.setDraft(next.map(localInput));s.setPeriod(key);s.setInvalid(false);
      }}>{t(ru,en)}</button>)}
      <button type="button" aria-pressed={s.period==='custom'} onClick={()=>s.setPeriod('custom')}><CalendarRange size={15}/>{t('Диапазон','Custom')}</button>
    </div>
    <label className="inline-field">{t('Агрегация','Aggregation')}
      <select value={s.bucket} onChange={e=>s.setBucket(e.target.value)}>
        <option value="auto">{t('Авто','Auto')}</option><option value="raw">{t('Все замеры','Raw')}</option><option value="5m">{t('5 минут','5 minutes')}</option>
        <option value="15m">{t('15 минут','15 minutes')}</option><option value="1h">{t('1 час','1 hour')}</option><option value="1d">{t('1 день','1 day')}</option>
      </select>
    </label>
  </div>
  {s.period==='custom' && <form className="custom-range" onSubmit={apply}>
    <label>{t('От','From')}<input type="datetime-local" value={s.draft[0]} onChange={e=>s.setDraft([e.target.value,s.draft[1]])} required/></label>
    <label>{t('До','To')}<input type="datetime-local" value={s.draft[1]} onChange={e=>s.setDraft([s.draft[0],e.target.value])} required/></label>
    <button className="btn primary" type="submit">{t('Применить','Apply')}</button>
  </form>}
  {s.invalid && <ErrorNote error="invalidPeriod" t={t}/>}
  {children}</section>;
}
function grouped(series: Series[]) {
  const groups = new Map<string,Series[]>();
  for (const item of series) {
    const key = item.metric+':'+item.unit;
    const existing = groups.get(key);
    if (existing) existing.push(item); else groups.set(key,[item]);
  }
  return Array.from(groups.entries());
}

export function HistoryView({t,lang,data,url}: ViewProps) {
  const settings=useRange();
  const [selected,setSelected]=useState<string[]>();
  const [showDaily,setShowDaily]=useState(false);
  const all=data.sensors ?? data.current.map(s=>s.sensor);
  const fallback=all.filter(s=>s.enabled && ['temperature','humidity'].includes(s.metric) && !!s.zone);
  const active=selected ?? (fallback.length ? fallback : all).map(s=>s.id);
  if (active.length) settings.query.set('sensors',active.join(','));
  const search=settings.query.toString();
  const result=useQuery<History>(active.length ? url+'/history?'+search : undefined);
  const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const daily=useQuery<Daily[]>(active.length && showDaily ? url+'/daily?'+search+'&timezone='+encodeURIComponent(timezone) : undefined);
  const history=result?.data;
  const byMetric=grouped(history?.series ?? []);
  const dayCharts=useMemo(()=>{
    const list: Series[]=[];
    for (const p of daily?.data ?? []) {
      let entry=list.find(s=>s.id===p.id && s.metric===p.metric && s.unit===p.unit);
      if (!entry) {
        entry={id:p.id,name:all.find(s=>s.id===p.id)?.name ?? p.id,metric:p.metric,unit:p.unit,points:[]};
        list.push(entry);
      }
      entry.points.push({at:new Date(p.hour*3600000).toISOString(),average:p.average,minimum:p.minimum,maximum:p.maximum,count:p.count});
    }
    return grouped(list);
  },[daily?.data,all]);
  return <><Header title={t('История измерений','Measurement history')} subtitle={t('Сравнение датчиков, событий журнала и суточных профилей.','Compare sensors, journal events and daily profiles.')}
    action={active.length > 0 && <div className="button-row"><a className="btn" href={'/api'+url+'/export/csv?'+search}><Download size={15}/>CSV</a><a className="btn" href={'/api'+url+'/export/json?'+search}><Download size={15}/>JSON</a></div>}/>
    <RangeControl settings={settings} t={t}>
      {all.length>0 && <fieldset className="sensor-picker"><legend>{t('Датчики','Sensors')}</legend>
        {all.map(s=><label key={s.id}><input type="checkbox" checked={active.includes(s.id)} onChange={e=>setSelected(e.target.checked ? [...active,s.id] : active.filter(id=>id!==s.id))}/>
          {display(t,s.name,data.station.demo)} <small>{unit(t,s.unit) || label(t,s.metric)}</small></label>)}</fieldset>}
    </RangeControl>
    <ErrorNote error={result?.error} t={t}/>
    {!active.length ? <Empty title={t('Выберите датчики','Select sensors')}/> : !history && !result?.error ? <Loading t={t}/> : null}
    {history && !byMetric.length && <Panel title={t('Динамика показаний','Trends')}><Empty title={t('Нет данных за период','No readings in this period')}/></Panel>}
    {history && byMetric.map(([key,lines])=><Panel key={key} title={label(t,lines[0].metric)} detail={history.events.length ? t('Отметки на графике — события журнала.','Chart markers link to journal events.') : undefined}>
      <TrendChart key={key+search} series={lines} range={[+new Date(history.from),+new Date(history.to)]} events={history.events}
        t={t} lang={lang} demo={data.station.demo} title={label(t,lines[0].metric)}/>
    </Panel>)}
    {history && history.stats.length>0 && <Panel title={t('Статистика за период','Period statistics')}>
      <div className="table-scroll"><table><thead><tr>{[t('Датчик','Sensor'),t('Параметр','Metric'),t('Минимум','Minimum'),t('Среднее','Average'),t('Максимум','Maximum'),t('Достоверных замеров','Valid readings')].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{history.stats.map(s=><tr key={s.id+s.metric+s.unit}><td><strong>{display(t,s.name,data.station.demo)}</strong></td><td>{label(t,s.metric)} · {unit(t,s.unit) || '0/1'}</td>
        <td>{fmt(s.minimum,lang)}</td><td>{fmt(s.average,lang)}</td><td>{fmt(s.maximum,lang)}</td><td>{s.count}</td></tr>)}</tbody></table></div>
    </Panel>}
    <Panel title={t('Суточные колебания','Daily variation')} detail={t('Средние значения по часам суток','Average by hour of day')+' · '+timezone}
      action={<button className="btn" type="button" onClick={()=>setShowDaily(!showDaily)}>{showDaily?t('Скрыть','Hide'):t('Показать','Show')}</button>}>
      {showDaily && <><ErrorNote error={daily?.error} t={t}/>{!daily?.data && !daily?.error && active.length>0 && <Loading t={t}/>}
        {daily?.data?.length===0 && <Empty title={t('Нет данных за период','No readings in this period')}/>}
        {dayCharts.map(([key,lines])=><div key={key} className="daily-plot"><h3>{label(t,lines[0].metric)}</h3>
          <TrendChart key={search} series={lines} range={[0,23*3600000]} horizontalUnit="hour" t={t} lang={lang} demo={data.station.demo} title={label(t,lines[0].metric)}/></div>)}</>}
    </Panel>
  </>;
}

export function CoolingView({t,lang,data,url}: ViewProps) {
  const settings=useRange();
  const query=settings.query.toString();
  const result=useQuery<CoolingHistory>(url+'/cooling?'+query);
  const measured=useQuery<History>(data.current.some(c=>c.sensor.role) ?
    url+'/history?'+query+'&sensors='+encodeURIComponent(data.current.filter(c=>c.sensor.role).map(c=>c.sensor.id).join(',')) : undefined);
  const entry=result?.data;
  const cooling=data.cooling;
  const power=t('Тепловая мощность','Thermal power');
  const difference=t('Перепад теплоносителя','Coolant temperature difference');
  const pointSeries=(id:'watts'|'delta',name:string,measurementUnit:string):Series[] =>
    [{id, name, metric:id, unit:measurementUnit, points:entry?.points.map(p=>({at:p.at,average:p[id],minimum:p[id],maximum:p[id],count:p[id]===null?0:1})) ?? []}];
  const range=[+new Date(settings.range[0]),+new Date(settings.range[1])] as [number,number];
  return <><Header title={t('Жидкостное охлаждение','Liquid cooling')} subtitle={t('Температуры контура, расход и расчётная тепловая мощность.','Loop temperatures, flow rate and calculated thermal power.')}/>
    <div className="metrics-grid">
      <Metric title={power} n={cooling.watts} suffix={unit(t,'W')} icon={Zap} lang={lang} sub={t('По синхронным замерам','From synchronized readings')}/>
      <Metric title={difference} n={cooling.delta} suffix="°C" icon={Thermometer} tone="sand" lang={lang} sub={t('Выход − вход','Outlet − inlet')}/>
      <Metric title={t('Расход теплоносителя','Coolant flow')} n={cooling.flow} suffix={unit(t,'L/min')} icon={Droplets} tone="blue" lang={lang} fraction={2}/>
      <Metric title={t('Воздух в аквариуме','Tank air')} n={cooling.tank} suffix="°C" icon={Gauge} lang={lang}/>
    </div>
    <Panel title={t('Контрольные точки','Monitoring points')}><div className="probe-grid">
      {[['window',label(t,'window-air')],['input',label(t,'coolant-in')],['output',label(t,'coolant-out')]].map(([key,title])=><div key={key} className="probe"><span className="metric-icon"><Waves size={18}/></span><div><h3>{title}</h3><strong>{fmt(cooling[key as 'window'|'input'|'output'],lang)}{cooling[key as 'window'|'input'|'output']!=null && ' °C'}</strong></div></div>)}
    </div></Panel>
    <RangeControl settings={settings} t={t}/>
    <ErrorNote error={result?.error ?? measured?.error} t={t}/>
    {!entry && !result?.error && <Loading t={t}/>}
    {entry && <div className="two-col">
      <Panel title={power} detail={t('Q = ṁ × c × ΔT','Q = ṁ × c × ΔT')}>
        <TrendChart key={'w'+query} title={power} series={pointSeries('watts',power,'W')} range={range} t={t} lang={lang} demo={false}/></Panel>
      <Panel title={difference}><TrendChart key={'d'+query} title={difference} series={pointSeries('delta',difference,'°C')} range={range} t={t} lang={lang} demo={false}/></Panel>
    </div>}
    {grouped(measured?.data?.series ?? []).map(([key,lines])=><Panel key={key} title={label(t,lines[0].metric)}>
      <TrendChart key={query} title={label(t,lines[0].metric)} series={lines} range={range} t={t} lang={lang} demo={data.station.demo}/>
    </Panel>)}
  </>;
}
