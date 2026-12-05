import { useState, type ReactNode } from 'react';
import { Activity, Camera as CameraIcon, Clock3, Droplets, Fan, Gauge, Layers3, Lightbulb, LucideIcon, Power, Radio, Sprout, Thermometer, Waves, Wind } from 'lucide-react';
import { Badge, Empty, ErrorNote, Header, Loading, Panel, ReadingBadge, useQuery } from './components';
import { TrendChart } from './chart';
import { display, fmt, label, time, unit, type T } from './i18n';
import type { History, Lang, Page, Summary, Current, Zone, EquipmentStatus, Camera } from './types';

export type ViewProps = { t: T; lang: Lang; data: Summary; url: string; go: (p: Page) => void; refresh: () => void };
const value = (sensor: Current | null | undefined) => sensor?.status === 'ok' ? sensor.reading?.value : null;
const climate = (c: Current) => c.sensor.metric === 'humidity' || c.sensor.metric === 'temperature' && !['window-air','coolant-in','coolant-out'].includes(c.sensor.role ?? '');
const kindIcon: Record<string, LucideIcon> = { lighting: Lightbulb, fogger: Wind, pump: Waves, fans: Fan, cooling: Thermometer, reservoir: Droplets };
const zoneIcon: Record<string, LucideIcon> = { canopy: Layers3, moss: Sprout, water: Waves };

export function Metric({ title, n, suffix, icon: Icon, tone = 'green', sub, lang, fraction }: {
  title: string; n: number | null | undefined; suffix?: string; icon: LucideIcon; tone?: string; sub?: ReactNode; lang: Lang; fraction?: number
}) {
  return <article className={'metric-card ' + tone}>
    <div className="metric-label"><span className="metric-icon"><Icon size={19}/></span><span>{title}</span></div>
    <div className="metric-value">{fmt(n,lang,fraction)}{n != null && suffix && <small>{suffix}</small>}</div>
    {sub && <div className="metric-foot">{sub}</div>}
  </article>;
}
function ZoneCard({ zone, t, lang, demo }: { zone: Zone; t: T; lang: Lang; demo: boolean }) {
  const Icon = zoneIcon[zone.id] ?? Layers3;
  const reading = (sensor: Current | null, kind: 'temperature' | 'humidity', icon: ReactNode) =>
    <div className="zone-reading"><small>{icon}{label(t,kind)}</small><b>{fmt(value(sensor),lang)}{value(sensor)!=null && <span>{kind==='temperature' ? '°C' : '%'}</span>}</b>
      {sensor?.status !== 'ok' && <ReadingBadge status={sensor?.status ?? 'missing'} t={t}/>}</div>;
  return <article className="zone-card"><div className="zone-title"><span className="metric-icon"><Icon size={19}/></span><div><h3>{display(t,zone.name,demo)}</h3><p>{display(t,zone.location,demo) || zone.id}</p></div></div>
    <div className="zone-values">{reading(zone.temperature,'temperature',<Thermometer size={14}/>)}{reading(zone.humidity,'humidity',<Droplets size={14}/>)}</div>
    <div className="zone-dew"><span>{label(t,'dew')}</span><b>{fmt(zone.dew,lang)}{zone.dew !== null && ' °C'}</b></div></article>;
}
function Zones({ data,t,lang }: Pick<ViewProps,'data'|'t'|'lang'>) {
  const order = ['canopy','moss','water'];
  const zones = [...data.zones].sort((a,b)=>(order.indexOf(a.id)+4)%4-(order.indexOf(b.id)+4)%4);
  return zones.length > 0 ? <div className="zone-grid">{zones.map(zone=><ZoneCard key={zone.id} zone={zone} t={t} lang={lang} demo={data.station.demo}/>)}</div> :
    <Empty title={t('Зоны не настроены','No zones configured')} text={t('Назначьте датчикам зоны на странице администрирования.','Assign sensor zones from Administration.')}/>;
}
function CameraEmpty({ t }: { t: T }) {
  return <div className="camera-empty"><div className="camera-corners"><span/><span/><span/><span/></div>
    <span className="camera-glyph"><CameraIcon size={24}/></span><strong>{t('Камера не подключена','No camera connected')}</strong>
    <small>{t('Ожидание источника видео','Waiting for a video source')}</small></div>;
}
export function cameraLink(camera: Camera) { return camera.gatewayUrl || (camera.protocol === 'rtsp' ? undefined : camera.sourceUrl); }

export function EquipmentRows({ items, t, lang, demo, compact = false }: { items: EquipmentStatus[]; t: T; lang: Lang; demo: boolean; compact?: boolean }) {
  if (!items.length) return <Empty icon={<Power size={24}/>} title={t('Оборудование не зарегистрировано','No equipment registered')}/>;
  return <div className={compact ? 'equipment-rows' : 'equipment-grid'}>
    {items.map(row => {
      const Icon = kindIcon[row.item.kind] ?? Activity;
      const reading = value(row.current);
      return <article key={row.item.id} className="equipment-row"><span className="metric-icon"><Icon size={18}/></span>
        <div><h3>{display(t,row.item.name,demo)}</h3>{!compact && <p>{row.current ? display(t,row.current.sensor.name,demo) : row.item.sensorId ?? t('Датчик не привязан','No sensor linked')}</p>}
          {!compact && row.current?.reading && <small>{time(row.current.reading.at,lang)}</small>}</div>
        <div className="equipment-state"><ReadingBadge status={row.status} t={t}/>
          {reading != null && row.current?.sensor.metric !== 'state' && <b>{fmt(reading,lang)} {unit(t,row.current?.sensor.unit ?? '')}</b>}</div>
      </article>;
    })}
  </div>;
}

export function Overview(props: ViewProps) {
  const { t,lang,data,url,go } = props;
  const demo = data.station.demo;
  const ids = data.current.filter(climate).map(c=>c.sensor.id).join(',');
  const history = useQuery<History>(ids ? url + '/history?bucket=5m&sensors=' + encodeURIComponent(ids) : undefined,0,30000);
  const recent = history?.data;
  const latest = data.lastMeasurement ? time(data.lastMeasurement,lang,{ hour:'2-digit', minute:'2-digit', second:'2-digit' }) : '—';
  const lowHigh = (a: number | null,b: number | null) => <><span>{t('Мин.','Min')} <b>{fmt(a,lang)}</b></span><span>{t('Макс.','Max')} <b>{fmt(b,lang)}</b></span></>;
  const dew = data.zones.filter(z=>z.dew!==null).map(z=>z.dew!);
  const shown = new Set(data.zones.flatMap(z=>[z.temperature?.sensor.id,z.humidity?.sensor.id]));
  const otherSensors = data.current.filter(c=>climate(c) && !shown.has(c.sensor.id));
  return <>
    <Header title={t('Обзор станции','Station overview')} subtitle={t('Микроклимат и состояние болотной экосистемы.','Microclimate and condition of the bog ecosystem.')}
      action={<span className="date-chip"><Clock3 size={15}/>{t('Последний замер','Last reading')} <b>{latest}</b></span>}/>
    <section className="hero">
      <div className="hero-content">
        <span className="hero-label"><Radio size={15}/>{demo ? t('СТАНЦИЯ · ДЕМО-РЕЖИМ','STATION · DEMO MODE') : t('СТАНЦИЯ НАБЛЮДЕНИЯ','OBSERVATION STATION')}</span>
        <h2>{demo ? t('Болотная экосистема','Bog ecosystem') : data.station.name}</h2>
        <p>{display(t,data.station.location,demo) || data.station.id}{demo && <> <span>·</span> {t('Данные симулятора','Simulator data')}</>}</p>
      </div>
      <span className={'hero-status '+(data.online?'online':'')}><i/>{data.online ? t('Станция онлайн','Station online') : t('Нет связи','Offline')}</span>
    </section>
    <div className="metrics-grid">
      <Metric title={t('Средняя температура','Average temperature')} n={data.temperature.average} suffix="°C" icon={Thermometer} tone="green" sub={lowHigh(data.temperature.minimum,data.temperature.maximum)} lang={lang}/>
      <Metric title={t('Средняя влажность','Average humidity')} n={data.humidity.average} suffix="%" icon={Droplets} tone="blue" sub={lowHigh(data.humidity.minimum,data.humidity.maximum)} lang={lang}/>
      <Metric title={t('Перепад температур','Temperature gradient')} n={data.gradient} suffix="°C" icon={Activity} tone="sand" sub={t('Максимум − минимум','Maximum − minimum')} lang={lang}/>
      <Metric title={t('Средняя точка росы','Mean dew point')} n={dew.length ? dew.reduce((a,b)=>a+b,0)/dew.length : null} suffix="°C" icon={Gauge} tone="green" sub={t('По доступным зонам','Across available zones')} lang={lang}/>
    </div>
    <section className="section"><div className="section-heading"><h2>{t('Зоны измерения','Measurement zones')}</h2><button className="text-btn" type="button" onClick={()=>go('climate')}>{t('Все датчики','All sensors')}</button></div><Zones {...props}/></section>
    {otherSensors.length>0 && <Panel title={t('Дополнительные датчики','Additional sensors')}>
      <SensorTable items={otherSensors} {...props}/></Panel>}
    <section className="section"><div className="section-heading"><h2>{t('Динамика микроклимата','Microclimate trends')}</h2><button className="text-btn" type="button" onClick={()=>go('history')}>{t('Открыть историю','View history')}</button></div>
      <ErrorNote error={history?.error} t={t}/><div className="two-col">
        {(['temperature','humidity'] as const).map(metric=><Panel key={metric} title={label(t,metric)} detail={t('Последние 24 часа','Last 24 hours')}>
          {recent ? <TrendChart series={recent.series.filter(s=>s.metric===metric)} range={[+new Date(recent.from),+new Date(recent.to)]} events={recent.events} t={t} lang={lang} demo={demo} title={label(t,metric)} compact/> :
            ids && !history?.error ? <Loading t={t}/> : <Empty title={t('Нет данных','No data')}/>}
        </Panel>)}
      </div>
    </section>
    <div className="two-col"><Panel title={t('Инженерные системы','Equipment')} detail={t('Состояние по телеметрии','Telemetry status')} action={<button className="text-btn" type="button" onClick={()=>go('engineering')}>{t('Подробнее','Details')}</button>}>
      <EquipmentRows items={data.equipment.slice(0,6)} t={t} lang={lang} demo={demo} compact/>
    </Panel>
    <Panel title={t('Камера экосистемы','Ecosystem camera')} action={<button className="text-btn" type="button" onClick={()=>go('video')}>{t('Камеры','Cameras')}</button>}>
      {data.cameras.length ? <div className="panel-body"><CameraView camera={data.cameras[0]} t={t}/></div> : <CameraEmpty t={t}/>}
    </Panel></div>
  </>;
}

function SensorTable({ items,t,lang,data }: ViewProps & { items: Current[] }) {
  return items.length===0 ? <Empty title={t('Нет зарегистрированных датчиков','No sensors registered')}/> :
    <div className="table-scroll"><table><thead><tr><th>{t('Датчик','Sensor')}</th><th>{t('Параметр','Metric')}</th><th>{t('Значение','Value')}</th><th>{t('Время','Time')}</th><th>{t('Состояние','Status')}</th></tr></thead>
      <tbody>{items.map(c=><tr key={c.sensor.id}><td><strong>{display(t,c.sensor.name,data.station.demo)}</strong><small>{c.sensor.id} · {display(t,c.sensor.location,data.station.demo)}</small></td>
        <td>{label(t,c.sensor.metric)}</td><td>{fmt(c.reading?.value,lang)} {c.reading?.value != null && unit(t,c.sensor.unit)}</td>
        <td>{time(c.reading?.at,lang)}</td><td><ReadingBadge status={c.status} t={t}/></td></tr>)}</tbody></table></div>;
}

export function Climate(props: ViewProps) {
  const {t,data,go}=props;
  return <><Header title={t('Микроклимат','Microclimate')} subtitle={t('Показания по зонам и состояние каждого датчика.','Zone readings and individual sensor status.')}
    action={<button className="btn" type="button" onClick={()=>go('history')}>{t('История измерений','Measurement history')}</button>}/>
    <Zones {...props}/><Panel title={t('Датчики микроклимата','Climate sensors')} detail={t('Точка росы рассчитана для парных замеров температуры и влажности.','Dew point uses paired temperature and humidity readings.')}>
      <SensorTable items={data.current.filter(climate)} {...props}/>
    </Panel></>;
}
export function Engineering(props: ViewProps) {
  const {t,data,lang,go}=props;
  return <><Header title={t('Инженерные системы','Equipment')} subtitle={t('Телеметрия освещения, насосов и других компонентов.','Telemetry from lighting, pumps and other components.')}/>
    <div className="metrics-grid equipment-counts">
      <Metric title={t('Зарегистрировано','Registered')} n={data.equipment.length} icon={Activity} lang={lang} fraction={0}/>
      <Metric title={t('В работе','Running')} n={data.equipment.filter(e=>e.status==='on').length} icon={Power} lang={lang} fraction={0}/>
      <Metric title={t('Нет данных','No data')} n={data.equipment.filter(e=>e.status==='missing').length} icon={Radio} tone="sand" lang={lang} fraction={0}/>
    </div>
    <Panel title={t('Компоненты станции','Station components')} action={<button className="text-btn" type="button" onClick={()=>go('history')}>{t('Сопоставить показания','Compare readings')}</button>}>
      <EquipmentRows items={data.equipment} t={t} lang={lang} demo={data.station.demo}/>
    </Panel></>;
}
function CameraView({ camera,t }: { camera: Camera; t: T }) {
  const view = cameraLink(camera);
  const [preview,setPreview]=useState(false);
  const [unavailable,setUnavailable]=useState(false);
  return <div className="camera-view"><div className="camera-info"><CameraIcon size={18}/><strong>{camera.name}</strong><Badge text={camera.protocol.toUpperCase()}/></div>
    {view ? <a className="btn" target="_blank" rel="noreferrer" href={view}>{t('Открыть источник','Open source')}</a> :
      <p>{t('Для RTSP требуется адрес браузерного шлюза.','RTSP requires a browser gateway URL.')}</p>}
    {camera.protocol==='mjpeg' && <button className="btn" type="button" aria-pressed={preview} onClick={()=>{setPreview(!preview);setUnavailable(false);}}>
      {preview?t('Скрыть видео','Hide video'):t('Показать MJPEG','Show MJPEG')}
    </button>}
    {preview && (unavailable ? <p role="status">{t('Видеопоток недоступен','Video stream unavailable')}</p> :
      <img className="camera-stream" src={camera.sourceUrl} alt={camera.name} referrerPolicy="no-referrer" onError={()=>setUnavailable(true)}/>)}</div>;
}
export function Video({ data,t,go,canEdit }: ViewProps & { canEdit: boolean }) {
  return <><Header title={t('Видеонаблюдение','Cameras')} subtitle={t('Камеры и источники видеонаблюдения станции.','Cameras and video sources for this station.')}
    action={canEdit && !data.station.demo && <button className="btn primary" type="button" onClick={()=>go('admin')}>{t('Настроить камеры','Configure cameras')}</button>}/>
    <Panel title={t('Источники видео','Video sources')} detail={t('HTTP, MJPEG или RTSP через локальный шлюз','HTTP, MJPEG or RTSP through a local gateway')}>
      {data.cameras.length ? <div className="panel-body stack">{data.cameras.map(camera=><CameraView key={camera.id} camera={camera} t={t}/>)}</div> : <CameraEmpty t={t}/>}
    </Panel></>;
}
