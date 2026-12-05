using Microsoft.AspNetCore.Identity;
using Npgsql;
using NpgsqlTypes;

namespace Taiga;

public sealed class Database(NpgsqlDataSource data)
{
    public NpgsqlDataSource Source => data;
    public static NpgsqlCommand Command(NpgsqlConnection connection, string sql, params object?[] values)
    {
        var cmd = new NpgsqlCommand(sql, connection);
        Add(cmd, values);
        return cmd;
    }
    private static void Add(NpgsqlCommand cmd, object?[] values)
    {
        foreach (var value in values)
            cmd.Parameters.Add(new NpgsqlParameter { Value = value ?? DBNull.Value });
    }
    public async Task<int> Execute(string sql, CancellationToken ct, params object?[] values)
    {
        await using var cmd = data.CreateCommand(sql);
        Add(cmd, values);
        return await cmd.ExecuteNonQueryAsync(ct);
    }
    public async Task<List<T>> Query<T>(string sql, Func<NpgsqlDataReader, T> map, CancellationToken ct, params object?[] values)
    {
        await using var cmd = data.CreateCommand(sql);
        Add(cmd, values);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        var rows = new List<T>();
        while (await reader.ReadAsync(ct)) rows.Add(map(reader));
        return rows;
    }
    public Task Log(string? station, string level, string name, string detail, CancellationToken ct) =>
        Execute("insert into technical_log(station_id,level,event,detail) values($1::text,$2,$3,$4)", ct, station, level, name, detail);
    public static string? Text(NpgsqlDataReader r, int index) => r.IsDBNull(index) ? null : r.GetString(index);
    public static double? Numeric(NpgsqlDataReader r, int index) => r.IsDBNull(index) ? null : r.GetDouble(index);
    public static DateTime? Date(NpgsqlDataReader r, int index) => r.IsDBNull(index) ? null : r.GetDateTime(index);

    public const string StationFields = "id,name,location,demo,poll_seconds,stale_seconds,retention_days,heat_capacity,density,last_seen";
    public const string SensorFields = "id,name,location,zone,metric,unit,role,minimum,maximum,enabled";
    public const string ReadingFields = "sensor_id,at,metric,unit,value,valid,quality";
    public static Station ReadStation(NpgsqlDataReader r) => new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetBoolean(3), r.GetInt32(4),
        r.GetInt32(5), r.GetInt32(6), r.GetDouble(7), r.GetDouble(8), Date(r, 9));
    public static Sensor ReadSensor(NpgsqlDataReader r) => new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3),
        r.GetString(4), r.GetString(5), Text(r, 6), Numeric(r, 7), Numeric(r, 8), r.GetBoolean(9));
    public static Reading ReadReading(NpgsqlDataReader r) => new(r.GetString(0), r.GetDateTime(1), r.GetString(2), r.GetString(3),
        Numeric(r, 4), r.GetBoolean(5), r.GetString(6));

    public async Task<Station?> Station(string id, CancellationToken ct) =>
        (await Query($"select {StationFields} from stations where id=$1", ReadStation, ct, id)).SingleOrDefault();
    public Task<List<Sensor>> Sensors(string station, CancellationToken ct) =>
        Query($"select {SensorFields} from sensors where station_id=$1 order by zone,id", ReadSensor, ct, station);
    public Task<List<Observation>> Observations(string station, DateTime from, DateTime to, int limit, CancellationToken ct) =>
        Query("""
            select o.id,o.category,o.title,o.notes,o.at,o.author,
                array(select p.id from photos p where p.observation_id=o.id order by p.id)
            from observations o where station_id=$1 and at >= $2 and at < $3 order by at desc,id limit $4
            """, r => new Observation(r.GetGuid(0),r.GetString(1),r.GetString(2),r.GetString(3),r.GetDateTime(4),
                r.GetString(5),r.GetFieldValue<Guid[]>(6)), ct, station, from, to, limit);

    public async Task Initialize(IConfiguration config, ILogger logger, CancellationToken ct)
    {
        await using var conn = await data.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);
        await using (var setup = Command(conn, """
            select pg_advisory_xact_lock(499409329);
            create table if not exists schema_migrations(version text primary key, at timestamptz not null default now());
            """)) await setup.ExecuteNonQueryAsync(ct);
        foreach (var file in Directory.GetFiles(Path.Combine(AppContext.BaseDirectory, "migrations"), "*.sql").Order())
        {
            var version = Path.GetFileName(file);
            await using var applied = Command(conn, "select exists(select 1 from schema_migrations where version=$1)", version);
            if ((bool)(await applied.ExecuteScalarAsync(ct))!) continue;
            await using var migration = Command(conn, await File.ReadAllTextAsync(file, ct));
            await migration.ExecuteNonQueryAsync(ct);
            await using var save = Command(conn, "insert into schema_migrations(version) values($1)", version);
            await save.ExecuteNonQueryAsync(ct);
        }
        var admin = config["Taiga:AdminUser"] ?? "admin";
        var password = config["Taiga:AdminPassword"];
        var generatePassword = string.IsNullOrEmpty(password);
        if (!Rules.Id(admin)) throw new InvalidOperationException("Invalid bootstrap admin username.");
        await using var userCount = Command(conn, "select count(*) from app_users");
        var firstRun = (long)(await userCount.ExecuteScalarAsync(ct))! == 0;
        if (firstRun)
        {
            password = generatePassword ? Rules.Key() : password;
            if (password!.Length < 12 || password.Length > 256)
                throw new InvalidOperationException("Bootstrap password must contain 12–256 characters.");
            await using var create = Command(conn, "insert into app_users(username,password_hash,role) values($1,$2,'admin')",
                admin, new PasswordHasher<string>().HashPassword(admin, password));
            await create.ExecuteNonQueryAsync(ct);
        }
        if (config.GetValue("Taiga:Demo", true))
        {
            await using var demoStation = Command(conn, """
                insert into stations(id,name,location,demo,key_hash,poll_seconds,stale_seconds,retention_days)
                values('demo','Taiga · Simulator','Лабораторный аквариум',true,$1,20,180,365)
                on conflict(id) do update set key_hash=excluded.key_hash where stations.demo;
                """, Rules.Hash(config["Taiga:DemoKey"] ?? "local-taiga-demo-key"));
            await demoStation.ExecuteNonQueryAsync(ct);
            await using var demo = Command(conn, """
                insert into sensors(station_id,id,name,location,zone,metric,unit,role,minimum,maximum) values
                ('demo','canopy-t','Верхний ярус','Под светильниками','canopy','temperature','°C',null,0,50),
                ('demo','canopy-h','Верхний ярус','Под светильниками','canopy','humidity','%',null,20,95),
                ('demo','moss-t','Моховой ярус','На уровне мха','moss','temperature','°C','tank-air',0,50),
                ('demo','moss-h','Моховой ярус','На уровне мха','moss','humidity','%',null,20,95),
                ('demo','water-t','Прибрежная зона','Над водой','water','temperature','°C',null,0,50),
                ('demo','water-h','Прибрежная зона','Над водой','water','humidity','%',null,20,95),
                ('demo','window-t','Воздух у окна','У окна','','temperature','°C','window-air',-30,65),
                ('demo','in-t','Вход контура','Вход','','temperature','°C','coolant-in',-10,70),
                ('demo','out-t','Выход контура','Выход','','temperature','°C','coolant-out',-10,70),
                ('demo','loop-flow','Расход','Контур','','flow','L/min','coolant-flow',0,10),
                ('demo','light-state','Освещение','','','state','bool',null,0,1),
                ('demo','fogger-state','Генератор тумана','','','state','bool',null,0,1),
                ('demo','pump-state','Циркуляционный насос','','','state','bool',null,0,1),
                ('demo','fan-state','Вентиляторы','','','state','bool',null,0,1),
                ('demo','cooling-state','Жидкостный контур','','','state','bool',null,0,1)
                on conflict do nothing;
                insert into equipment(station_id,id,name,kind,sensor_id) values
                ('demo','light','Освещение','lighting','light-state'),
                ('demo','fogger','Генератор тумана','fogger','fogger-state'),
                ('demo','pump','Циркуляционный насос','pump','pump-state'),
                ('demo','fan','Вентиляторы','fans','fan-state'),
                ('demo','cooling','Жидкостный контур','cooling','cooling-state'),
                ('demo','reservoir','Резервуар воды','reservoir',null)
                on conflict do nothing;
                insert into observations(id,station_id,category,title,notes,at,author) values
                ('71a114e5-84bc-422b-b1ac-430a3426ec11','demo','watering','Увлажнение сфагнума','После увлажнения показания нижнего яруса выросли.',now()-interval '3 hours','simulator'),
                ('71a114e5-84bc-422b-b1ac-430a3426ec12','demo','cooling','Проверка жидкостного контура','Проверена циркуляция теплоносителя и разница температур на входе и выходе.',now()-interval '8 hours','simulator'),
                ('71a114e5-84bc-422b-b1ac-430a3426ec13','demo','moss','Наблюдение за моховым ярусом','На сфагнуме отмечен прирост новых побегов.',now()-interval '1 day','simulator')
                on conflict do nothing;
                """);
            await demo.ExecuteNonQueryAsync(ct);
        }
        await tx.CommitAsync(ct);
        if (firstRun && generatePassword)
            logger.LogWarning("First-run administrator {Username}; generated password: {Password}", admin, password);
    }
}
