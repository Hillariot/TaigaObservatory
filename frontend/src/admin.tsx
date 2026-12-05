import { useState, type FormEvent, type ReactNode } from 'react';
import { Clipboard, KeyRound, Plus, Server, Settings2, ShieldCheck } from 'lucide-react';
import { Badge, Empty, ErrorNote, Header, Loading, Panel, useQuery } from './components';
import { label, time, type T } from './i18n';
import { api, ApiError, stationPath, type Account, type AdminStation, type Camera, type Equipment, type Lang, type Sensor, type Station, type Summary, type TechEvent } from './types';

const tabs = [
  ['stations','Станции','Stations'],['sensors','Датчики','Sensors'],['equipment','Оборудование','Equipment'],
  ['cameras','Камеры','Cameras'],['users','Пользователи','Users'],['log','Технический журнал','Technical log']
] as const;
type Tab = typeof tabs[number][0];
const roles = ['window-air','tank-air','coolant-in','coolant-out','coolant-flow'];
const kinds = ['lighting','fogger','pump','fans','cooling','reservoir'];
const idPattern = '[a-z0-9][a-z0-9_\\-]{0,47}';
const read=(form:FormData,key:string)=>String(form.get(key) ?? '').trim();
const number=(form:FormData,key:string)=>Number(read(form,key));
const nullable=(form:FormData,key:string)=>read(form,key) || null;
const optionalNumber=(form:FormData,key:string)=>nullable(form,key)===null ? null : number(form,key);

function Form({ children,t,save,action,onCancel }: { children:ReactNode; t:T; save:(form:FormData)=>Promise<void>; action?:string; onCancel?:()=>void }) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string>();
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setBusy(true);setError(undefined);
    try { await save(form); }
    catch (err) { setError(err instanceof ApiError ? err.code : 'network'); }
    finally { setBusy(false); }
  }
  return <form className="panel-body form-grid" onSubmit={submit}>{children}
    <div className="full"><ErrorNote t={t} error={error}/><div className="button-row">
      <button className="btn primary" disabled={busy}>{busy ? t('Сохранение…','Saving…') : action ?? t('Сохранить','Save')}</button>
      {onCancel && <button className="btn" type="button" onClick={onCancel}>{t('Отмена','Cancel')}</button>}
    </div></div>
  </form>;
}
function Identifier({t,id}: {t:T;id?:string}) {
  return <label>{t('Идентификатор','Identifier')}<input name="id" required maxLength={48} pattern={idPattern} defaultValue={id} readOnly={!!id}/>
    {!id && <small>{t('a–z, 0–9, дефис или подчёркивание','a–z, 0–9, hyphen or underscore')}</small>}</label>;
}
function StationEditor({t,stored,save,cancel}: {t:T;stored?:AdminStation;save:(form:FormData)=>Promise<void>;cancel?:()=>void}) {
  const s=stored?.station;
  return <Form t={t} save={save} onCancel={cancel}>
    <Identifier t={t} id={s?.id}/>
    <label>{t('Название станции','Station name')}<input name="name" defaultValue={s?.name} maxLength={120} required/></label>
    <label>{t('Расположение','Location')}<input name="location" defaultValue={s?.location} maxLength={120}/></label>
    <label>{t('HTTP-адрес для опроса','Polling URL')}<input type="url" name="pollUrl" defaultValue={stored?.pollUrl ?? ''} placeholder="http://192.168.1.25/telemetry" maxLength={500}/><small>{t('Локальный IPv4. Оставьте пустым для режима POST.','Local IPv4. Leave empty for push-only mode.')}</small></label>
    <label>{t('Интервал опроса, с','Polling interval, s')}<input type="number" name="pollSeconds" defaultValue={s?.pollSeconds ?? 30} min={5} max={86400} required/></label>
    <label>{t('Порог устаревания, с','Stale threshold, s')}<input type="number" name="staleSeconds" defaultValue={s?.staleSeconds ?? 180} min={10} max={604800} required/></label>
    <label>{t('Хранение показаний, дней','Reading retention, days')}<input type="number" name="retentionDays" defaultValue={s?.retentionDays ?? 365} min={1} max={3650} required/></label>
    <label>{t('Теплоёмкость, Дж/(кг·К)','Specific heat, J/(kg·K)')}<input name="heatCapacity" type="number" step="any" min={0.01} max={100000} defaultValue={s?.heatCapacity ?? 4186} required/></label>
    <label>{t('Плотность теплоносителя, кг/л','Coolant density, kg/L')}<input name="density" type="number" step="any" min={0.001} max={100} defaultValue={s?.density ?? .997} required/></label>
  </Form>;
}
function SensorEditor({t,sensor,save,cancel}: {t:T;sensor?:Sensor;save:(form:FormData)=>Promise<void>;cancel:()=>void}) {
  const [metric,setMetric]=useState(sensor?.metric ?? 'temperature');
  const defaultUnits:Record<string,string>={temperature:'°C',humidity:'%',flow:'L/min',state:'bool'};
  return <Form t={t} save={save} onCancel={cancel}>
    <Identifier t={t} id={sensor?.id}/>
    <label>{t('Название датчика','Sensor name')}<input name="name" defaultValue={sensor?.name} maxLength={120} required/></label>
    <label>{t('Расположение','Location')}<input name="location" defaultValue={sensor?.location} maxLength={120}/></label>
    <label>{t('Зона измерения','Measurement zone')}<input name="zone" defaultValue={sensor?.zone} maxLength={48}/><small>{t('Общее имя зоны для пары датчиков температуры и влажности.','Use the same zone for paired temperature and humidity sensors.')}</small></label>
    <label>{t('Тип параметра','Metric type')}<input name="metric" value={metric} onChange={e=>setMetric(e.target.value)} list="metric-types" pattern={idPattern} required/>
      <datalist id="metric-types"><option value="temperature"/><option value="humidity"/><option value="flow"/><option value="state"/></datalist></label>
    <label>{t('Единица измерения','Unit')}<input key={metric} name="unit" defaultValue={defaultUnits[metric] ?? sensor?.unit} maxLength={24} required/></label>
    <label>{t('Роль в системе охлаждения','Cooling role')}<select name="role" defaultValue={sensor?.role ?? ''}><option value="">{t('Без роли','No role')}</option>{roles.map(role=><option key={role} value={role}>{label(t,role)}</option>)}</select></label>
    <label>{t('Нижняя граница','Lower limit')}<input type="number" step="any" name="minimum" defaultValue={sensor?.minimum ?? undefined}/></label>
    <label>{t('Верхняя граница','Upper limit')}<input type="number" step="any" name="maximum" defaultValue={sensor?.maximum ?? undefined}/></label>
    <label className="check"><input name="enabled" type="checkbox" defaultChecked={sensor?.enabled ?? true}/>{t('Датчик активен','Sensor enabled')}</label>
  </Form>;
}
function EquipmentEditor({t,item,sensors,save,cancel}: {t:T;item?:Equipment;sensors:Sensor[];save:(form:FormData)=>Promise<void>;cancel:()=>void}) {
  return <Form t={t} save={save} onCancel={cancel}><Identifier t={t} id={item?.id}/>
    <label>{t('Название','Name')}<input name="name" defaultValue={item?.name} maxLength={120} required/></label>
    <label>{t('Тип оборудования','Equipment type')}<select name="kind" defaultValue={item?.kind}>{kinds.map(k=><option value={k} key={k}>{label(t,k)}</option>)}</select></label>
    <label>{t('Источник телеметрии','Telemetry sensor')}<select name="sensorId" defaultValue={item?.sensorId ?? ''}>
      <option value="">{t('Без датчика','No sensor')}</option>{sensors.map(s=><option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}</select></label>
  </Form>;
}
function CameraEditor({t,item,save,cancel}: {t:T;item?:Camera;save:(form:FormData)=>Promise<void>;cancel:()=>void}) {
  return <Form t={t} save={save} onCancel={cancel}>
    <label>{t('Название камеры','Camera name')}<input name="name" defaultValue={item?.name} maxLength={120} required/></label>
    <label>{t('Протокол','Protocol')}<select name="protocol" defaultValue={item?.protocol}><option value="http">HTTP</option><option value="mjpeg">MJPEG</option><option value="rtsp">RTSP</option></select></label>
    <label>{t('Адрес камеры','Camera address')}<input name="sourceUrl" type="url" placeholder="http://192.168.1.24/stream" defaultValue={item?.sourceUrl} required maxLength={500}/></label>
    <label>{t('Браузерный шлюз','Browser gateway')}<input name="gatewayUrl" type="url" placeholder="http://192.168.1.24:8888/camera" defaultValue={item?.gatewayUrl ?? ''} maxLength={500}/></label>
  </Form>;
}
function UserEditor({t,item,save,cancel}: {t:T;item?:Account;save:(form:FormData)=>Promise<void>;cancel:()=>void}) {
  return <Form t={t} save={save} onCancel={cancel}>
    <label>{t('Имя пользователя','Username')}<input name="username" pattern={idPattern} defaultValue={item?.username} maxLength={48} required autoComplete="off"/></label>
    <label>{t('Роль','Role')}<select name="role" defaultValue={item?.role ?? 'observer'}><option value="observer">{label(t,'observer')}</option><option value="admin">{label(t,'admin')}</option></select></label>
    <label>{t('Пароль','Password')}<input name="password" type="password" minLength={12} maxLength={256} required={!item} autoComplete="new-password"/>
      <small>{item ? t('Пустое поле сохраняет текущий пароль.','Leave blank to keep the current password.') : t('Минимум 12 символов','At least 12 characters')}</small></label>
    <label className="check"><input name="enabled" type="checkbox" defaultChecked={item?.enabled ?? true}/>{t('Учётная запись активна','Account enabled')}</label>
  </Form>;
}
type Props = { t:T;lang:Lang;station:Station|undefined;summary:Summary|undefined;stations:Station[];selectStation:(id:string)=>void;reload:()=>void };
export function Admin({t,lang,station,summary,stations,selectStation,reload}:Props) {
  const [tab,setTab]=useState<Tab>('stations');
  const [editing,setEditing]=useState('');
  const [rev,setRev]=useState(0);
  const [deviceKey,setDeviceKey]=useState('');
  const [copied,setCopied]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState<string>();
  const [before,setBefore]=useState<number>();
  const path=station ? '/admin'+stationPath(station.id) : undefined;
  const detail=useQuery<AdminStation>(path,rev);
  const users=useQuery<Account[]>(tab==='users' ? '/admin/users' : undefined,rev);
  const logs=useQuery<TechEvent[]>(tab==='log' ? '/admin/log'+(before?'?before='+before:'') : undefined,rev);
  function saved() { setNotice(t('Изменения сохранены','Changes saved'));setEditing('');setRev(x=>x+1);reload(); }
  function changeTab(next:Tab) {setTab(next);setEditing('');setNotice('');setError(undefined);}
  const edit=(id:string)=>{setEditing(id);setNotice('');setError(undefined);};
  const action=(title:string,id='+')=><button type="button" className={'btn '+(id==='+'?'primary':'')} onClick={()=>edit(id)}>{id==='+' && <Plus size={16}/>} {title}</button>;
  const cancel=()=>setEditing('');
  const readOnly=!station || station.demo;
  const addStation=tab==='stations' && editing==='+';
  const unavailable=<Panel title={t('Настройки станции','Station settings')}><Empty icon={<Server size={24}/>} title={t('Выберите реальную станцию','Select a real station')}
    text={t('Для демонстрационной станции используется конфигурация симулятора.','The demo station uses its simulator configuration.')}/></Panel>;
  const stationsTab=<>
    <Panel title={t('Станции наблюдения','Observation stations')} action={action(t('Добавить станцию','Add station'))}>
      {stations.length ? <div className="admin-rows">{stations.map(s=><button type="button" className={'admin-row '+(station?.id===s.id?'selected':'')} key={s.id}
        onClick={()=>{selectStation(s.id);setEditing('');setDeviceKey('');}}>
        <span className="metric-icon"><Server size={18}/></span><span><strong>{s.name}</strong><small>{s.id} {s.location && !s.demo && '· '+s.location}</small></span>
        <Badge text={s.demo?t('Демо','Demo'):t('Реальная','Live')} mood={s.demo?'warn':'good'}/></button>)}</div> :
        <Empty title={t('Станций пока нет','No stations yet')}/>}
    </Panel>
    {addStation && <Panel title={t('Новая станция','New station')}><StationEditor t={t} cancel={cancel} save={async form=>{
      const result=await api<{id:string;deviceKey:string}>('/admin/stations','POST',stationBody(form));
      setDeviceKey(result.deviceKey);setCopied(false);selectStation(result.id);saved();
    }}/></Panel>}
    {!addStation && (readOnly?unavailable:<Panel title={t('Настройки станции','Station settings')} detail={station?.id}
      action={path && <button type="button" className="btn" onClick={async()=>{
        if (!window.confirm(t('Создать новый ключ? Текущий ключ перестанет работать.','Rotate the key? The current key will stop working.'))) return;
        try { const r=await api<{deviceKey:string}>(path+'/key','POST');setDeviceKey(r.deviceKey);setCopied(false); }
        catch (err) {setError(err instanceof ApiError ? err.code : 'network');}
      }}><KeyRound size={16}/>{t('Заменить ключ','Rotate key')}</button>}>
      {detail?.data ? <StationEditor key={station?.id} t={t} stored={detail.data} save={async form=>{await api(path!,'PUT',stationBody(form));saved();}}/> :
        detail?.error ? <ErrorNote error={detail.error} t={t}/> : <Loading t={t}/>}</Panel>)}
  </>;
  const sensor=detail?.data?.sensors.find(s=>s.id===editing);
  const equipment=summary?.equipment.find(s=>s.item.id===editing)?.item;
  const camera=summary?.cameras.find(c=>c.id===editing);
  const user=users?.data?.find(u=>u.id===editing);
  const sensorTitle=t('Датчики станции','Station sensors'), equipmentTitle=t('Инженерные компоненты','Equipment components');
  return <><Header title={t('Администрирование','Administration')} subtitle={t('Конфигурация станций, доступ и техническая диагностика.','Station settings, access and technical diagnostics.')} action={<Badge text={label(t,'admin')} mood="good"/>}/>
    <div className="admin-tabs segmented" aria-label={t('Настройки','Settings')}>{tabs.map(([key,ru,en])=><button type="button" key={key} aria-pressed={tab===key} onClick={()=>changeTab(key)}>{t(ru,en)}</button>)}</div>
    {notice && <div className="notice success" role="status"><ShieldCheck size={17}/>{notice}</div>}
    <ErrorNote error={error} t={t}/>
    {deviceKey && tab==='stations' && <Panel title={t('Ключ устройства','Device key')} detail={t('Скопируйте ключ для прошивки. Повторно ключ не отображается.','Copy the key into the firmware. It is shown only once.')}
      action={<button className="btn" type="button" onClick={async()=>{try{await navigator.clipboard.writeText(deviceKey);setCopied(true);}catch{setCopied(false);}}}><Clipboard size={15}/>{copied?t('Скопирован','Copied'):t('Копировать','Copy')}</button>}>
      <div className="panel-body"><input className="key-field" value={deviceKey} aria-label={t('Ключ устройства','Device key')} readOnly onFocus={e=>e.target.select()}/></div></Panel>}
    {tab==='stations' && stationsTab}
    {tab==='sensors' && (readOnly ? unavailable : <>
      <Panel title={sensorTitle} detail={station?.name} action={action(t('Добавить датчик','Add sensor'))}>
        <ErrorNote error={detail?.error} t={t}/>
        {detail?.data ? <EditRows rows={detail.data.sensors.map(s=>({id:s.id,name:s.name,sub:s.id+' · '+label(t,s.metric),state:s.enabled?t('Активен','Enabled'):t('Отключён','Disabled')}))} edit={edit} t={t}/> : !detail?.error && <Loading t={t}/>}
      </Panel>
      {editing && <Panel title={sensor ? t('Настройки датчика','Sensor settings') : t('Новый датчик','New sensor')}>
        <SensorEditor key={editing} t={t} sensor={sensor} cancel={cancel} save={async f=>{
          const id=read(f,'id');
          await api(path+'/sensors/'+id,'PUT',{id,name:read(f,'name'),location:read(f,'location'),zone:read(f,'zone'),
            metric:read(f,'metric'),unit:read(f,'unit'),role:nullable(f,'role'),minimum:optionalNumber(f,'minimum'),maximum:optionalNumber(f,'maximum'),enabled:f.has('enabled')});
          saved();
        }}/></Panel>}
    </>)}
    {tab==='equipment' && (readOnly ? unavailable : <>
      <Panel title={equipmentTitle} detail={station?.name} action={action(t('Добавить компонент','Add component'))}>
        <EditRows rows={(summary?.equipment??[]).map(({item:s})=>({id:s.id,name:s.name,sub:label(t,s.kind),state:s.sensorId ?? t('Нет датчика','No sensor')}))} edit={edit} t={t}/></Panel>
      {editing && <Panel title={equipment ? t('Настройки компонента','Component settings') : t('Новый компонент','New component')}>
        <EquipmentEditor key={editing} t={t} item={equipment} sensors={detail?.data?.sensors??[]} cancel={cancel} save={async f=>{
          const id=read(f,'id');await api(path+'/equipment/'+id,'PUT',{id,name:read(f,'name'),kind:read(f,'kind'),sensorId:nullable(f,'sensorId')});saved();
        }}/></Panel>}
    </>)}
    {tab==='cameras' && (readOnly ? unavailable : <>
      <Panel title={t('Камеры станции','Station cameras')} detail={station?.name} action={action(t('Добавить камеру','Add camera'))}>
        <EditRows rows={(summary?.cameras??[]).map(c=>({id:c.id,name:c.name,sub:c.sourceUrl,state:c.protocol.toUpperCase()}))} edit={edit} t={t}/></Panel>
      {editing && <Panel title={camera ? t('Настройки камеры','Camera settings') : t('Новая камера','New camera')}
        action={camera && <button className="btn danger" type="button" onClick={async()=>{
          if (!window.confirm(t('Удалить эту камеру?','Remove this camera?'))) return;
          try { await api(path+'/cameras/'+camera.id,'DELETE');saved(); }
          catch (err) {setError(err instanceof ApiError ? err.code : 'network');}
        }}>{t('Удалить','Remove')}</button>}>
        <CameraEditor key={editing} t={t} item={camera} cancel={cancel} save={async f=>{
          await api(path+'/cameras'+(camera?'/'+camera.id:''),camera?'PUT':'POST',
            {name:read(f,'name'),protocol:read(f,'protocol'),sourceUrl:read(f,'sourceUrl'),gatewayUrl:nullable(f,'gatewayUrl')});saved();
        }}/></Panel>}
    </>)}
    {tab==='users' && <>
      <Panel title={t('Учётные записи','Accounts')} action={action(t('Добавить пользователя','Add user'))}>
        <ErrorNote error={users?.error} t={t}/>{users?.data ? <EditRows rows={users.data.map(u=>({id:u.id,name:u.username,sub:label(t,u.role),state:u.enabled?t('Активен','Enabled'):t('Отключён','Disabled')}))} edit={edit} t={t}/> : !users?.error && <Loading t={t}/>}</Panel>
      {editing && <Panel title={user?t('Настройки пользователя','Account settings'):t('Новый пользователь','New user')}><UserEditor key={editing} t={t} item={user} cancel={cancel} save={async f=>{
        await api('/admin/users'+(user?'/'+user.id:''),user?'PUT':'POST',{username:read(f,'username'),role:read(f,'role'),enabled:f.has('enabled'),password:String(f.get('password')??'')||null});saved();
      }}/></Panel>}
    </>}
    {tab==='log' && <Panel title={t('Технический журнал','Technical log')}>
      <ErrorNote error={logs?.error} t={t}/>
      {logs?.data?.length===0 && <Empty title={t('Журнал пуст','No log events')}/>}
      {!logs && <Loading t={t}/>}
      {logs?.data && logs.data.length>0 && <div className="table-scroll"><table><thead><tr>{[t('Время','Time'),t('Станция','Station'),t('Уровень','Level'),t('Событие','Event'),t('Детали','Details')].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{logs.data.map(row=><tr key={row.id}><td>{time(row.at,lang)}</td><td>{row.stationId??'—'}</td><td><Badge text={label(t,row.level)} mood={row.level==='warning'?'warn':'muted'}/></td><td>{label(t,row.event)}</td><td>{row.detail}</td></tr>)}</tbody></table></div>}
      {(before || logs?.data?.length===200) && <div className="panel-body button-row">{before && <button type="button" className="btn" onClick={()=>setBefore(undefined)}>{t('Свежие события','Latest events')}</button>}
        {logs?.data?.length===200 && <button type="button" className="btn" onClick={()=>setBefore(logs.data!.at(-1)?.id)}>{t('Ещё события','More events')}</button>}</div>}
    </Panel>}
  </>;
}
function stationBody(form:FormData) {
  return {id:read(form,'id'),name:read(form,'name'),location:read(form,'location'),pollUrl:nullable(form,'pollUrl'),
    pollSeconds:number(form,'pollSeconds'),staleSeconds:number(form,'staleSeconds'),retentionDays:number(form,'retentionDays'),
    heatCapacity:number(form,'heatCapacity'),density:number(form,'density')};
}
function EditRows({rows,edit,t}: {rows:{id:string;name:string;sub:string;state:string}[];edit:(id:string)=>void;t:T}) {
  return rows.length ? <div className="admin-rows">{rows.map(row=><div className="admin-row" key={row.id}><span className="metric-icon"><Settings2 size={17}/></span>
    <span><strong>{row.name}</strong><small>{row.sub}</small></span><Badge text={row.state}/><button type="button" className="btn" onClick={()=>edit(row.id)}>{t('Изменить','Edit')}</button></div>)}</div> :
    <Empty title={t('Нет записей','No records')}/>;
}
