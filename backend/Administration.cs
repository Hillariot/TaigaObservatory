using Microsoft.AspNetCore.Identity;

namespace Taiga;

public static class Administration
{
    public static void MapAdministration(this RouteGroupBuilder api)
    {
        var admin = api.MapGroup("/admin").RequireAuthorization("admin").WithTags("Administration");
        admin.MapPost("/stations", async (StationInput input, Database db, CancellationToken ct) =>
        {
            Rules.Check(input);
            if (input.Id == "demo") throw new InputError("invalidStation");
            var key = Rules.Key();
            await db.Execute("""
                insert into stations(id,name,location,key_hash,poll_url,poll_seconds,stale_seconds,retention_days,heat_capacity,density)
                values($1,$2,$3,$4,$5::text,$6,$7,$8,$9,$10)
                """,ct,input.Id,input.Name,input.Location,Rules.Hash(key),input.PollUrl,input.PollSeconds,input.StaleSeconds,
                input.RetentionDays,input.HeatCapacity,input.Density);
            await db.Log(input.Id,"info","station-created",input.Id,ct);
            return Results.Created($"/api/admin/stations/{input.Id}",new { input.Id,DeviceKey=key });
        });
        var station = admin.MapGroup("/stations/{id}");
        station.MapGet("", async (string id, Database db, IConfiguration config, CancellationToken ct) =>
        {
            var s = await db.Station(id,ct);
            if (s is null || s.Demo && !Routes.ShowDemo(config)) return Results.NotFound();
            var pollUrl = (await db.Query("select poll_url from stations where id=$1",r=>Database.Text(r,0),ct,id)).Single();
            return Results.Ok(new { Station=s,PollUrl=pollUrl,Sensors=await db.Sensors(id,ct) });
        });
        station.MapPut("", async (string id, StationInput input, Database db, CancellationToken ct) =>
        {
            Rules.Check(input);
            if (id != input.Id) throw new InputError("invalidStation");
            var updated = await db.Execute("""
                update stations set name=$2,location=$3,poll_url=$4::text,poll_seconds=$5,stale_seconds=$6,retention_days=$7,
                heat_capacity=$8,density=$9 where id=$1 and not demo
                """,ct,id,input.Name,input.Location,input.PollUrl,input.PollSeconds,input.StaleSeconds,input.RetentionDays,input.HeatCapacity,input.Density);
            if (updated == 0) return Results.NotFound();
            await db.Log(id,"info","station-updated",id,ct);
            return Results.NoContent();
        });
        station.MapPost("/key", async (string id, Database db, CancellationToken ct) =>
        {
            var key = Rules.Key();
            var updated = await db.Execute("update stations set key_hash=$2 where id=$1 and not demo",ct,id,Rules.Hash(key));
            if (updated == 0) return Results.NotFound();
            await db.Log(id,"info","key-rotated",id,ct);
            return Results.Ok(new { DeviceKey=key });
        });
        station.MapPut("/sensors/{sensorId}", async (string id, string sensorId, Sensor sensor, Database db, CancellationToken ct) =>
        {
            Rules.Check(sensor);
            if (sensorId != sensor.Id) throw new InputError("invalidSensor");
            var updated = await db.Execute("""
                insert into sensors(station_id,id,name,location,zone,metric,unit,role,minimum,maximum,enabled)
                select id,$2,$3,$4,$5,$6,$7,$8::text,$9::double precision,$10::double precision,$11 from stations where id=$1 and not demo
                on conflict(station_id,id) do update set name=excluded.name,location=excluded.location,zone=excluded.zone,
                metric=excluded.metric,unit=excluded.unit,role=excluded.role,minimum=excluded.minimum,maximum=excluded.maximum,enabled=excluded.enabled
                """,ct,id,sensor.Id,sensor.Name,sensor.Location,sensor.Zone,sensor.Metric,sensor.Unit,sensor.Role,sensor.Minimum,sensor.Maximum,sensor.Enabled);
            if (updated == 0) return Results.NotFound();
            await db.Log(id,"info","sensor-saved",sensor.Id,ct);
            return Results.NoContent();
        });
        station.MapPut("/equipment/{equipmentId}", async (string id, string equipmentId, Equipment item, Database db, CancellationToken ct) =>
        {
            if (item.Id != equipmentId || !Rules.Id(item.Id) || !Rules.Label(item.Name) || !Rules.Kinds.Contains(item.Kind)
                || (item.SensorId is not null && !Rules.Id(item.SensorId))) throw new InputError("invalidEquipment");
            var updated = await db.Execute("""
                insert into equipment(station_id,id,name,kind,sensor_id)
                select id,$2,$3,$4,$5::text from stations where id=$1 and not demo
                on conflict(station_id,id) do update set name=excluded.name,kind=excluded.kind,sensor_id=excluded.sensor_id
                """,ct,id,item.Id,item.Name,item.Kind,item.SensorId);
            if (updated == 0) return Results.NotFound();
            await db.Log(id,"info","equipment-saved",item.Id,ct);
            return Results.NoContent();
        });
        station.MapPost("/cameras", async (string id, CameraInput input, Database db, CancellationToken ct) =>
        {
            CheckCamera(input);
            var camera = Guid.NewGuid();
            var added = await db.Execute("""
                insert into cameras(id,station_id,name,protocol,source_url,gateway_url)
                select $2,id,$3,$4,$5,$6::text from stations where id=$1 and not demo
                """,ct,id,camera,input.Name,input.Protocol,input.SourceUrl,input.GatewayUrl);
            if (added == 0) return Results.NotFound();
            await db.Log(id,"info","camera-added",input.Name,ct);
            return Results.Created($"/api/admin/stations/{id}/cameras/{camera}",new { Id=camera });
        });
        station.MapPut("/cameras/{camera:guid}", async (string id, Guid camera, CameraInput input, Database db, CancellationToken ct) =>
        {
            CheckCamera(input);
            var updated = await db.Execute("""
                update cameras c set name=$3,protocol=$4,source_url=$5,gateway_url=$6::text
                from stations s where c.station_id=s.id and s.id=$1 and c.id=$2 and not s.demo
                """,ct,id,camera,input.Name,input.Protocol,input.SourceUrl,input.GatewayUrl);
            return updated > 0 ? Results.NoContent() : Results.NotFound();
        });
        station.MapDelete("/cameras/{camera:guid}", async (string id, Guid camera, Database db, CancellationToken ct) =>
        {
            var removed = await db.Execute("""
                delete from cameras c using stations s where c.station_id=s.id and s.id=$1 and c.id=$2 and not s.demo
                """,ct,id,camera);
            return removed > 0 ? Results.NoContent() : Results.NotFound();
        });

        admin.MapGet("/users", (Database db, CancellationToken ct) =>
            db.Query("select id,username,role,enabled from app_users order by username",r=>new User(r.GetGuid(0),r.GetString(1),r.GetString(2),r.GetBoolean(3)),ct));
        admin.MapPost("/users", async (AccountInput input, PasswordHasher<string> hasher, Database db, CancellationToken ct) =>
        {
            CheckUser(input,true);
            var id = Guid.NewGuid();
            await db.Execute("insert into app_users(id,username,password_hash,role,enabled) values($1,$2,$3,$4,$5)",
                ct,id,input.Username,hasher.HashPassword(input.Username,input.Password!),input.Role,input.Enabled);
            await db.Log(null,"info","user-created",input.Username,ct);
            return Results.Created($"/api/admin/users/{id}",new { Id=id });
        });
        admin.MapPut("/users/{id:guid}", async (Guid id, AccountInput input, PasswordHasher<string> hasher, Database db, CancellationToken ct) =>
        {
            CheckUser(input,false);
            var hash = string.IsNullOrEmpty(input.Password) ? null : hasher.HashPassword(input.Username,input.Password);
            await using var conn = await db.Source.OpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);
            await using (var guard = Database.Command(conn,"select pg_advisory_xact_lock(499409330)")) await guard.ExecuteNonQueryAsync(ct);
            await using (var check = Database.Command(conn,"""
                select exists(select 1 from app_users where id=$1 and role='admin' and enabled)
                    and not exists(select 1 from app_users where id<>$1 and role='admin' and enabled)
                """,id))
                if ((input.Role!="admin" || !input.Enabled) && (bool)(await check.ExecuteScalarAsync(ct))!) throw new InputError("lastAdmin");
            await using var save = Database.Command(conn,"""
                update app_users set username=$2,role=$3,enabled=$4,password_hash=coalesce($5::text,password_hash),security_stamp=gen_random_uuid()
                where id=$1
                """,id,input.Username,input.Role,input.Enabled,hash);
            var updated = await save.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            if (updated == 0) return Results.NotFound();
            await db.Log(null,"info","user-updated",input.Username,ct);
            return Results.NoContent();
        });
        admin.MapGet("/log", (string? stationId, long? before, Database db, CancellationToken ct) =>
            db.Query("""
                select id,at,station_id,level,event,detail from technical_log
                where ($1::text is null or station_id=$1) and ($2::bigint is null or id<$2)
                order by id desc limit 200
                """,r=>new TechEvent(r.GetInt64(0),r.GetDateTime(1),Database.Text(r,2),r.GetString(3),r.GetString(4),r.GetString(5)),ct,stationId,before));
    }

    private static void CheckCamera(CameraInput input)
    {
        if (!Rules.Label(input.Name) || input.Protocol is not ("http" or "mjpeg" or "rtsp") ||
            !(input.Protocol == "rtsp" ? Rules.LanUrl(input.SourceUrl,"rtsp") : Rules.LanUrl(input.SourceUrl,"http","https")) ||
            (input.GatewayUrl is not null && !Rules.LanUrl(input.GatewayUrl,"http","https"))) throw new InputError("invalidCamera");
    }

    private static void CheckUser(AccountInput input, bool creating)
    {
        if (!Rules.Id(input.Username) || input.Role is not ("admin" or "observer") ||
            (creating || !string.IsNullOrEmpty(input.Password)) && input.Password is not { Length: >=12 and <=256 })
            throw new InputError("invalidUser");
    }
}
