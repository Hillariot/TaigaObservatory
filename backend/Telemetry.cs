using Npgsql;

namespace Taiga;

public sealed class Telemetry(Database db)
{
    public async Task<int> Ingest(Station station, Packet packet, CancellationToken ct)
    {
        if (packet.Readings is null || packet.Readings.Count is < 1 or > 128) throw new InputError("invalidPacket");
        var now = DateTime.UtcNow;
        var defaultAt = packet.At?.UtcDateTime ?? now;
        var oldest = now.AddDays(-station.RetentionDays);
        await using var conn = await db.Source.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);
        await using (var stationLock = Database.Command(conn, "select id from stations where id=$1 for update", station.Id))
            await stationLock.ExecuteScalarAsync(ct);

        var sensors = new Dictionary<string, Sensor>();
        await using (var cmd = Database.Command(conn, $"select {Database.SensorFields} from sensors where station_id=$1 and enabled for share", station.Id))
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
            {
                var sensor = Database.ReadSensor(reader);
                sensors.Add(sensor.Id, sensor);
            }

        var points = new Dictionary<(string, DateTime), Reading>();
        foreach (var datum in packet.Readings)
        {
            if (datum is null || !Rules.Id(datum.SensorId) || !sensors.TryGetValue(datum.SensorId, out var sensor))
                throw new InputError("unknownSensor");
            var at = datum.At?.UtcDateTime ?? defaultAt;
            if (at < oldest || at > now.AddMinutes(2)) throw new InputError("invalidTimestamp");
            // PostgreSQL persists timestamps at microsecond precision.
            at = new DateTime(at.Ticks - at.Ticks % 10, DateTimeKind.Utc);
            if (!points.TryAdd((sensor.Id,at), Rules.Classify(datum,sensor,at))) throw new InputError("duplicateReading");
        }

        await using var batch = new NpgsqlBatch(conn, tx);
        foreach (var r in points.Values)
        {
            var insert = new NpgsqlBatchCommand("""
                insert into readings(station_id,sensor_id,at,metric,unit,value,valid,quality)
                values($1,$2,$3,$4,$5,$6::double precision,$7,$8) on conflict do nothing
                """);
            foreach (var value in new object?[]{ station.Id, r.SensorId, r.At, r.Metric, r.Unit, r.Value, r.Valid, r.Quality })
                insert.Parameters.Add(new NpgsqlParameter { Value = value ?? DBNull.Value });
            batch.BatchCommands.Add(insert);
        }
        var written = await batch.ExecuteNonQueryAsync(ct);
        await using (var seen = Database.Command(conn, "update stations set last_seen=now() where id=$1", station.Id))
            await seen.ExecuteNonQueryAsync(ct);
        if (written > 0 && points.Values.Any(r => !r.Valid))
        {
            await using var issue = Database.Command(conn, """
                insert into technical_log(station_id,level,event,detail) values($1,'warning','sensor-quality',$2)
                """, station.Id, string.Join(", ", points.Values.Where(r => !r.Valid).Select(r => $"{r.SensorId} · {r.Quality}").Distinct()));
            await issue.ExecuteNonQueryAsync(ct);
        }
        await tx.CommitAsync(ct);
        return written;
    }

    public async Task<Current[]> Latest(Station station, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        return (await db.Query($"""
            select {string.Join(",", Database.SensorFields.Split(',').Select(f => "s."+f))},
                r.sensor_id,r.at,r.metric,r.unit,r.value,r.valid,r.quality
            from sensors s left join lateral (
                select {Database.ReadingFields} from readings r
                where r.station_id=s.station_id and r.sensor_id=s.id and r.metric=s.metric and r.unit=s.unit and r.at <= $2
                order by at desc limit 1
            ) r on true where s.station_id=$1 and s.enabled order by s.zone,s.id
            """, r =>
        {
            var sensor = Database.ReadSensor(r);
            var point = r.IsDBNull(10) ? null : new Reading(r.GetString(10),r.GetDateTime(11),r.GetString(12),r.GetString(13),
                Database.Numeric(r,14),r.GetBoolean(15),r.GetString(16));
            var status = point is null ? "missing" : (now - point.At).TotalSeconds > station.StaleSeconds ? "stale" : point.Quality;
            return new Current(sensor,point,status);
        }, ct, station.Id, now)).ToArray();
    }
    public static double? Value(Current? current) => current is { Status: "ok" } ? current.Reading?.Value : null;
    public static Reading? ByRole(IEnumerable<Current> current, string role) =>
        current.FirstOrDefault(c => c.Sensor.Role == role && c.Status == "ok")?.Reading;
    public static int PairTolerance(Station station) => Math.Clamp(station.PollSeconds, 5, 120);
    public Task<List<Equipment>> Equipment(string id, CancellationToken ct) =>
        db.Query("select id,name,kind,sensor_id from equipment where station_id=$1 order by kind,id",
            r => new Equipment(r.GetString(0),r.GetString(1),r.GetString(2),Database.Text(r,3)),ct,id);
    public Task<List<Camera>> Cameras(string id, CancellationToken ct) =>
        db.Query("select id,name,protocol,source_url,gateway_url from cameras where station_id=$1 order by name",
            r => new Camera(r.GetGuid(0),r.GetString(1),r.GetString(2),r.GetString(3),Database.Text(r,4)),ct,id);

    public async Task<object> Summary(Station station, CancellationToken ct)
    {
        var current = await Latest(station,ct);
        var zones = current.Where(c => c.Sensor.Zone.Length != 0).GroupBy(c => c.Sensor.Zone)
            .Select(g =>
            {
                var t = g.FirstOrDefault(c => c.Sensor.Metric == "temperature");
                var h = g.FirstOrDefault(c => c.Sensor.Metric == "humidity");
                var dew = t?.Reading is { } tr && h?.Reading is { } hr &&
                    Math.Abs((tr.At - hr.At).TotalSeconds) <= PairTolerance(station)
                    ? Rules.Dew(Value(t),Value(h)) : null;
                return new { Id = g.Key, Name = (t ?? h ?? g.First()).Sensor.Name,
                    Location = (t ?? h ?? g.First()).Sensor.Location, Temperature = t, Humidity = h, Dew = dew };
            }).ToArray();
        var air = current.Where(c => c.Sensor.Role is not ("window-air" or "coolant-in" or "coolant-out"));
        var temperature = Stats.From(air.Where(c => c.Sensor.Metric == "temperature").Select(Value).OfType<double>());
        var humidity = Stats.From(air.Where(c => c.Sensor.Metric == "humidity").Select(Value).OfType<double>());
        var equipment = (await Equipment(station.Id,ct)).Select(item =>
        {
            var sensor = current.FirstOrDefault(c => c.Sensor.Id == item.SensorId);
            var value = Value(sensor);
            return new { Item = item, Current = sensor, Status = value is null ? "missing" :
                sensor!.Sensor.Metric == "state" ? value == 1 ? "on" : "off" : "ok" };
        });
        var input = ByRole(current,"coolant-in");
        var output = ByRole(current,"coolant-out");
        var flow = ByRole(current,"coolant-flow");
        var cooling = Rules.Cooling(input,output,flow,station.HeatCapacity,station.Density,PairTolerance(station));
        return new
        {
            Station = station, Online = station.LastSeen is { } seen && (DateTime.UtcNow - seen).TotalSeconds <= station.StaleSeconds,
            LastMeasurement = current.Select(c => c.Reading?.At).DefaultIfEmpty().Max(), Current = current, Zones = zones, Sensors = await db.Sensors(station.Id,ct),
            Temperature = temperature, Humidity = humidity,
            Gradient = temperature.Count >= 2 ? temperature.Maximum - temperature.Minimum : null,
            Cooling = new { Window = ByRole(current,"window-air")?.Value, Tank = ByRole(current,"tank-air")?.Value,
                Input = input?.Value, Output = output?.Value, Flow = flow?.Value, cooling.Delta, cooling.Watts },
            Equipment = equipment, Cameras = await Cameras(station.Id,ct)
        };
    }
}
