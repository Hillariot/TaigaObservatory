import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { CalendarDays, Minus, Plus, RotateCcw } from 'lucide-react';
import { Empty } from './components';
import { display, fmt, time, unit, type T } from './i18n';
import type { Lang, Observation, Series } from './types';

const palette = ['#378365','#89a63f','#ab7847','#4c7e9d','#966ab3','#bd6466','#4a9297','#7976ca'];
const humidityPalette = ['#30868d','#517fc4','#8a78ae','#378365','#a48242','#bd6466'];
type Range = [number, number];

function nearest(points: { x: number; value: number | null }[], target: number) {
  let lo = 0, hi = points.length - 1;
  if (hi < 0) return undefined;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (points[mid].x < target) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && target - points[lo - 1].x < points[lo].x - target ? points[lo - 1] : points[lo];
}

export function TrendChart({ series, range, events = [], t, lang, demo, title, compact = false, horizontalUnit }: {
  series: Series[]; range: Range; events?: Observation[]; t: T; lang: Lang; demo: boolean; title: string; compact?: boolean; horizontalUnit?: 'hour'
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hidden, setHidden] = useState<string[]>([]);
  const [zoom, setZoom] = useState<Range>();
  const [drag, setDrag] = useState<Range>();
  const [hover, setHover] = useState<number>();
  const [event, setEvent] = useState<Observation>();
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(entries => setWidth(Math.max(240,entries[0].contentRect.width)));
    observer.observe(box.current);
    return () => observer.disconnect();
  },[]);
  const domain = zoom && zoom[0] >= range[0] && zoom[1] <= range[1] ? zoom : range;
  const colors = series[0]?.metric === 'humidity' ? humidityPalette : palette;
  const chartSeries = series.map((line, i) => ({
    ...line, key: [line.id,line.metric,line.unit].join(':'), color: colors[i % colors.length],
    plot: line.points.map(p => ({ x: +new Date(p.at), value: p.average })).filter(p => p.x >= domain[0] && p.x <= domain[1])
  }));
  const shown = chartSeries.filter(line => !hidden.includes(line.key));
  let minimum = Infinity, maximum = -Infinity;
  for (const line of shown) for (const p of line.plot) if (p.value !== null) {
    minimum = Math.min(minimum,p.value); maximum = Math.max(maximum,p.value);
  }
  const empty = !Number.isFinite(minimum);
  const span = Math.max((maximum - minimum) / 3, .025);
  const magnitude = 10 ** Math.floor(Math.log10(span));
  const inc = ([1,2,2.5,5,10].find(i => i * magnitude >= span) ?? 10) * magnitude;
  const precision = [0,1,2,3].find(digits => {
    const scaled = inc * 10 ** digits;
    return Math.abs(Math.round(scaled) - scaled) < 1e-8;
  }) ?? 3;
  const floor = Math.floor((minimum - inc * .13) / inc) * inc;
  const ceiling = Math.ceil((maximum + inc * .13) / inc) * inc;
  const height = compact ? 174 : 232;
  const left = 43, right = 12, top = 14, bottom = 28;
  const innerW = width - left - right, innerH = height - top - bottom;
  const x = (n: number) => left + (n - domain[0]) / Math.max(1,domain[1] - domain[0]) * innerW;
  const y = (n: number) => top + (ceiling - n) / (ceiling - floor) * innerH;
  const fromX = (n: number) => domain[0] + Math.max(0,Math.min(1,(n-left)/innerW)) * (domain[1]-domain[0]);
  const pointer = (e: PointerEvent<SVGSVGElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
  const ticks = empty ? [] : Array.from({ length: Math.min(7,Math.round((ceiling-floor)/inc)+1) },(_,i)=>floor+inc*i);
  const xCount = width < 380 ? 4 : 6;
  const axis = Array.from({ length:xCount },(_,i)=>domain[0]+ (domain[1]-domain[0])*i/(xCount-1));
  const viewEvents = events.filter(o=>+new Date(o.at)>=domain[0] && +new Date(o.at)<=domain[1]);
  const pointLabel = (stamp: number) => horizontalUnit === 'hour' ? String(new Date(stamp).getUTCHours()).padStart(2,'0') + ':00' :
    time(new Date(stamp).toISOString(),lang,domain[1]-domain[0]<=36*3600000 ? {hour:'2-digit',minute:'2-digit'} : {month:'short',day:'numeric'});
  function zoomBy(scale: number) {
    const center = (domain[0]+domain[1])/2;
    const half = Math.max(15_000,(domain[1]-domain[0])*scale/2);
    setZoom([Math.max(range[0],center-half),Math.min(range[1],center+half)]);
    setHover(undefined);
  }
  function linePath(data: typeof shown[number]['plot']) {
    const gaps = data.slice(1).map((p,i)=>p.x-data[i].x).filter(v=>v>0).sort((a,b)=>a-b);
    const maxGap = (gaps[Math.floor(gaps.length/2)] ?? Infinity)*3.25;
    let previous: number | undefined;
    return data.map(p => {
      if (p.value === null) { previous = undefined; return ''; }
      const move = previous == null || p.x-previous > maxGap;
      previous = p.x;
      return (move ? 'M' : 'L') + x(p.x).toFixed(2) + ',' + y(p.value).toFixed(2);
    }).join(' ');
  }

  return <div className="chart" ref={box}>
    {empty ? <Empty title={t('Нет данных за период','No readings in this period')}/> :
      <div className="plot" onPointerLeave={() => { if (!drag) setHover(undefined); }}>
        <svg width={width} height={height} role="img" aria-label={title} className="plot-svg"
          onPointerDown={e => {
            if (e.pointerType === 'touch' || e.button !== 0 || (e.target as Element).closest('.event-line')) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const at = fromX(pointer(e)); setDrag([at,at]); setEvent(undefined);
          }}
          onPointerMove={e => { if (e.pointerType !== 'touch') {
            const at = fromX(pointer(e)); setHover(at); if (drag) setDrag([drag[0],at]);
          } }}
          onPointerUp={e => {
            const at = fromX(pointer(e)); setHover(at);
            if (drag && Math.abs(x(drag[0])-x(at)) > 12) { setZoom([Math.min(drag[0],at),Math.max(drag[0],at)]); setHover(undefined); }
            setDrag(undefined);
          }}
          onPointerCancel={() => { setDrag(undefined); setHover(undefined); }}>
          {ticks.map(v=><g key={v}><line x1={left} x2={width-right} y1={y(v)} y2={y(v)} className="gridline"/>
            <text x={left-9} y={y(v)+4} textAnchor="end">{fmt(Math.abs(v) < 1e-10 ? 0 : v,lang,precision)}</text></g>)}
          {axis.map((stamp,i)=><text key={i} x={x(stamp)} y={height-7} textAnchor={i===0 ? 'start' : i===xCount-1 ? 'end' : 'middle'}>{pointLabel(stamp)}</text>)}
          {viewEvents.map(o => <g key={o.id} className="event-line" role="button" tabIndex={0} aria-label={display(t,o.title,demo)}
            onClick={()=>setEvent(event?.id===o.id ? undefined : o)} onKeyDown={e=>{ if(e.key==='Enter'||e.key===' '){e.preventDefault();setEvent(o);} }}>
            <line x1={x(+new Date(o.at))} x2={x(+new Date(o.at))} y1={top} y2={height-bottom} strokeWidth={12} stroke="transparent"/>
            <line x1={x(+new Date(o.at))} x2={x(+new Date(o.at))} y1={top} y2={height-bottom} className="event-marker"/>
            <circle cx={x(+new Date(o.at))} cy={top+2} r={3.5}/><title>{display(t,o.title,demo)}</title></g>)}
          {shown.map(line => {
            const valid = line.plot.filter(d=>d.value!==null);
            return <g key={line.key} pointerEvents="none"><path d={linePath(line.plot)} fill="none" stroke={line.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
              {valid.length < 20 && valid.map(p=><circle key={p.x} cx={x(p.x)} cy={y(p.value!)} r={2.25} fill={line.color}/>)}</g>;
          })}
          {drag && <rect x={Math.min(x(drag[0]),x(drag[1]))} width={Math.abs(x(drag[1])-x(drag[0]))} y={top} height={innerH} className="zoom-shade" pointerEvents="none"/>}
          {hover !== undefined && hover >= domain[0] && hover <= domain[1] && <line x1={x(hover)} x2={x(hover)} y1={top} y2={height-bottom} className="cursor-line" pointerEvents="none"/>}
        </svg>
        {hover !== undefined && !drag && !event && <div className="chart-tooltip" style={{ left: Math.max(0,Math.min(width-176,x(hover)+8)) }}>
          <strong>{horizontalUnit ? pointLabel(hover) : time(new Date(hover).toISOString(),lang)}</strong>
          {shown.map(line => { const p=nearest(line.plot,hover); return p ? <div key={line.key}><i style={{ background:line.color }}/>{display(t,line.name,demo)}<b>{fmt(p.value,lang)} {unit(t,line.unit)}</b></div> : null; })}
        </div>}
      </div>}
    {event && <div className="chart-event"><CalendarDays size={16}/><div><strong>{display(t,event.title,demo)}</strong><small>{time(event.at,lang)} · {display(t,event.notes,demo)}</small></div><button className="mini-btn" type="button" onClick={()=>setEvent(undefined)} aria-label={t('Закрыть','Close')}>×</button></div>}
    <div className="chart-footer">
      <div className="legend">{chartSeries.map(line => <button key={line.key} type="button" aria-pressed={!hidden.includes(line.key)} onClick={()=>{
        setHidden(hidden.includes(line.key) ? hidden.filter(s=>s!==line.key) : [...hidden,line.key]); setEvent(undefined);
      }}><i style={{ background:line.color }}/>{display(t,line.name,demo)}</button>)}</div>
      {!empty && !compact && <div className="zoom-buttons">
        <button className="mini-btn" type="button" onClick={()=>zoomBy(.55)} title={t('Приблизить','Zoom in')} aria-label={t('Приблизить','Zoom in')}><Plus size={15}/></button>
        <button className="mini-btn" type="button" onClick={()=>zoomBy(1.8)} title={t('Отдалить','Zoom out')} aria-label={t('Отдалить','Zoom out')}><Minus size={15}/></button>
        <button className="mini-btn" type="button" onClick={()=>{setZoom(undefined);setHover(undefined);}} title={t('Сбросить масштаб','Reset zoom')} aria-label={t('Сбросить масштаб','Reset zoom')}><RotateCcw size={14}/></button>
      </div>}
    </div>
  </div>;
}
