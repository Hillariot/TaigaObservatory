using System.Text;
using System.Text.Json;

namespace Taiga;

public record HistoryFilter(DateTime From, DateTime To, string[] Sensors, int Seconds, string Bucket)
{
    public static HistoryFilter Create(DateTimeOffset? from, DateTimeOffset? to, string? sensors, string? bucket)
    {
        var end = to?.UtcDateTime ?? DateTime.UtcNow.AddSeconds(1);
        var start = from?.UtcDateTime ?? end.AddHours(-24);
        if (start >= end || (end - start).TotalDays > 3660 || start.Year < 1970 || end.Year > 9998)
            throw new InputError("invalidPeriod");
        var ids = (sensors ?? "").Split(',',StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).Distinct().ToArray();
        if (ids.Length > 128 || ids.Any(id => !Rules.Id(id))) throw new InputError("invalidSensor");
        bucket ??= "auto";
        if (bucket == "auto") bucket = (end - start).TotalHours switch { <= 3 => "raw", <= 24 => "5m", <= 168 => "15m", <= 744 => "1h", _ => "1d" };
        if (!Rules.Buckets.TryGetValue(bucket,out var seconds)) throw new InputError("invalidAggregation");
        return new(start,end,ids,seconds,bucket);
    }
}

public sealed class History(Database db)
{
    const int PointLimit = 50_000;
    const string Filter = "r.station_id=$1 and r.at >= $2 and r.at < $3 and (cardinality($4::text[])=0 or r.sensor_id=any($4::text[]))";
    public async Task<object> Read(string station, HistoryFilter f, CancellationToken ct)
    {
        var time = f.Seconds == 0 ? "r.at" : "date_bin(make_interval(secs => $5),r.at,timestamptz '1970-01-01')";
        var counts = await db.Query($"""
            select r.sensor_id,r.metric,r.unit,s.name,avg(r.value) filter(where r.valid),
                min(r.value) filter(where r.valid),max(r.value) filter(where r.valid),count(*) filter(where r.valid)
            from readings r join sensors s on s.station_id=r.station_id and s.id=r.sensor_id where {Filter}
            group by r.sensor_id,r.metric,r.unit,s.name order by s.name,r.sensor_id,r.metric,r.unit
            """, r => new { Id=r.GetString(0), Metric=r.GetString(1), Unit=r.GetString(2), Name=r.GetString(3),
                Average=Database.Numeric(r,4), Minimum=Database.Numeric(r,5), Maximum=Database.Numeric(r,6), Count=r.GetInt64(7) },
            ct,station,f.From,f.To,f.Sensors);
        var points = await db.Query($"""
            select r.sensor_id,r.metric,r.unit,{time} as period,avg(r.value) filter(where r.valid),
                min(r.value) filter(where r.valid),max(r.value) filter(where r.valid),count(*) filter(where r.valid)
            from readings r where {Filter} group by r.sensor_id,r.metric,r.unit,period
            order by period,r.sensor_id,r.metric,r.unit limit {PointLimit + 1}
            """, r => (Key: (r.GetString(0),r.GetString(1),r.GetString(2)), Point: new Point(r.GetDateTime(3),
                Database.Numeric(r,4),Database.Numeric(r,5),Database.Numeric(r,6),r.GetInt64(7))),
            ct,f.Seconds == 0 ? [station,f.From,f.To,f.Sensors] : [station,f.From,f.To,f.Sensors,f.Seconds]);
        if (points.Count > PointLimit) throw new InputError("historyTooLarge");
        var bySensor = points.ToLookup(p => p.Key,p=>p.Point);
        return new
        {
            f.From,f.To,f.Bucket,
            Series = counts.Select(s => new Series(s.Id,s.Name,s.Metric,s.Unit,bySensor[(s.Id,s.Metric,s.Unit)].ToList())),
            Stats = counts,
            Events = await db.Observations(station,f.From,f.To,1000,ct)
        };
    }

    public async Task<object> Daily(string station, HistoryFilter f, string? timezone, CancellationToken ct)
    {
        timezone ??= "UTC";
        if (timezone.Length > 80 || !(await db.Query("select exists(select 1 from pg_timezone_names where name=$1)",
            r=>r.GetBoolean(0),ct,timezone)).Single()) throw new InputError("invalidTimezone");
        return await db.Query($"""
            select r.sensor_id,r.metric,r.unit,extract(hour from r.at at time zone $5)::int as hour,
                avg(r.value),min(r.value),max(r.value),count(*)
            from readings r where {Filter} and r.valid and r.metric in ('temperature','humidity')
            group by r.sensor_id,r.metric,r.unit,hour order by r.sensor_id,hour
            """, r=>new { Id=r.GetString(0),Metric=r.GetString(1),Unit=r.GetString(2),Hour=r.GetInt32(3),
            Average=r.GetDouble(4),Minimum=r.GetDouble(5),Maximum=r.GetDouble(6),Count=r.GetInt64(7) },
            ct,station,f.From,f.To,f.Sensors,timezone);
    }

    public async Task<object> Cooling(Station station, HistoryFilter f, CancellationToken ct)
    {
        var bin = f.Seconds == 0 ? "at" : "date_bin(make_interval(secs => $8),at,timestamptz '1970-01-01')";
        var points = await db.Query($"""
            with roles as (
                select id,role from sensors where station_id=$1 and enabled and role in ('coolant-in','coolant-out','coolant-flow')
            ), aligned as (
                select o.at, (o.value-i.value) as delta, (o.value-i.value)*f.value*$6*$7/60.0 as watts
                from roles os join readings o on o.station_id=$1 and o.sensor_id=os.id and o.valid and o.metric='temperature' and o.unit='°C'
                left join lateral (
                    select i.value from roles ins join readings i on i.station_id=$1 and i.sensor_id=ins.id
                    where ins.role='coolant-in' and i.valid and i.metric='temperature' and i.unit='°C'
                    and i.at between o.at-make_interval(secs=>$5) and o.at+make_interval(secs=>$5) and i.at <= $4
                    order by abs(extract(epoch from i.at-o.at)),i.at desc limit 1
                ) i on true
                left join lateral (
                    select f.value from roles fs join readings f on f.station_id=$1 and f.sensor_id=fs.id
                    where fs.role='coolant-flow' and f.valid and f.metric='flow' and f.unit='L/min' and f.value >= 0
                    and f.at between o.at-make_interval(secs=>$5) and o.at+make_interval(secs=>$5) and f.at <= $4
                    order by abs(extract(epoch from f.at-o.at)),f.at desc limit 1
                ) f on true
                where os.role='coolant-out' and o.at >= $2 and o.at < $3 and o.at <= $4
            )
            select {bin} as period,avg(delta),avg(watts) from aligned group by period order by period limit {PointLimit + 1}
            """,r=>new DerivedPoint(r.GetDateTime(0),Database.Numeric(r,1),Database.Numeric(r,2)),ct,
            f.Seconds == 0 ? [station.Id,f.From,f.To,DateTime.UtcNow,Telemetry.PairTolerance(station)/2.0,station.HeatCapacity,station.Density]
                : [station.Id,f.From,f.To,DateTime.UtcNow,Telemetry.PairTolerance(station)/2.0,station.HeatCapacity,station.Density,f.Seconds]);
        if (points.Count > PointLimit) throw new InputError("historyTooLarge");
        return new { f.From,f.To,f.Bucket,Points=points };
    }

    public async Task Export(HttpContext http, string station, HistoryFilter f, string format, CancellationToken ct)
    {
        if (format is not ("csv" or "json")) throw new InputError("invalidFormat");
        var csv = format == "csv";
        http.Response.ContentType = csv ? "text/csv; charset=utf-8" : "application/json; charset=utf-8";
        http.Response.Headers.ContentDisposition = $"attachment; filename=taiga-{station}.{format}";
        await using var command = db.Source.CreateCommand($"""
            select {Database.ReadingFields} from readings r where {Filter} order by at,sensor_id
            """);
        foreach (var value in new object[]{station,f.From,f.To,f.Sensors}) command.Parameters.Add(new() { Value = value });
        await using var reader = await command.ExecuteReaderAsync(ct);
        await using var writer = new StreamWriter(http.Response.Body,new UTF8Encoding(csv),leaveOpen:true);
        if (csv) await writer.WriteLineAsync("stationId,sensorId,at,metric,unit,value,valid,quality");
        else await writer.WriteAsync("[");
        var first = true;
        while (await reader.ReadAsync(ct))
        {
            var r = Database.ReadReading(reader);
            if (csv) await writer.WriteLineAsync(string.Join(',',Rules.Csv(station),Rules.Csv(r.SensorId),Rules.Csv(r.At.ToString("O")),
                Rules.Csv(r.Metric),Rules.Csv(r.Unit),Rules.Number(r.Value),r.Valid ? "true" : "false",Rules.Csv(r.Quality)));
            else
            {
                if (!first) await writer.WriteAsync(",");
                await writer.WriteAsync(JsonSerializer.Serialize(new { StationId=station,r.SensorId,r.At,r.Metric,r.Unit,r.Value,r.Valid,r.Quality },
                    JsonSerializerOptions.Web));
            }
            first = false;
        }
        if (!csv) await writer.WriteAsync("]");
        await writer.FlushAsync(ct);
    }
}
