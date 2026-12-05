using System.Security.Claims;
using Npgsql;

namespace Taiga;

public static class Routes
{
    public static bool ShowDemo(IConfiguration config) => config.GetValue("Taiga:Demo",true);
    public static async Task<Station?> Visible(string id, Database db, ClaimsPrincipal user, IConfiguration config, CancellationToken ct)
    {
        var station = await db.Station(id,ct);
        return station?.Demo == true && !ShowDemo(config) || station?.Demo == false && user.HasClaim("demo-user","true") ? null : station;
    }

    public static RouteGroupBuilder MapTelemetry(this RouteGroupBuilder api)
    {
        api.MapPost("/stations/{id}/telemetry", async (string id, Packet packet, [Microsoft.AspNetCore.Mvc.FromHeader(Name="X-Device-Key")] string? key, Database db,
            Telemetry telemetry, IConfiguration config, CancellationToken ct) =>
        {

            if (key is not { Length: > 0 and <= 128 } || !Rules.Id(id)) return Results.Unauthorized();
            var device = (await db.Query("select key_hash,demo from stations where id=$1",r=>(Hash:r.GetString(0),Demo:r.GetBoolean(1)),ct,id))
                .SingleOrDefault();
            if (device.Hash is null || device.Demo && !ShowDemo(config) || !Rules.KeyMatches(device.Hash,key)) return Results.Unauthorized();
            var station = (await db.Station(id,ct))!;
            return Results.Accepted(value:new { Accepted=await telemetry.Ingest(station,packet,ct) });
        }).WithTags("Device telemetry").WithDescription("Send a batch with X-Device-Key. Every reading must reference a registered sensor.");

        api.MapGet("/stations", async (ClaimsPrincipal user, Database db, IConfiguration config, CancellationToken ct) =>
            await db.Query($"select {Database.StationFields} from stations where ($1 and demo) or ($2 and not demo) order by demo,id",
                Database.ReadStation,ct,ShowDemo(config),!user.HasClaim("demo-user","true")))
            .RequireAuthorization().WithTags("Stations");

        var station = api.MapGroup("/stations/{id}").RequireAuthorization();
        station.MapGet("/summary", async (string id, Database db, Telemetry telemetry, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
            await Visible(id,db,user,config,ct) is { } s ? Results.Ok(await telemetry.Summary(s,ct)) : Results.NotFound()).WithTags("Stations");
        station.MapGet("/history", async (string id, DateTimeOffset? from, DateTimeOffset? to, string? sensors, string? bucket,
            Database db, History history, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
            await Visible(id,db,user,config,ct) is not null
                ? Results.Ok(await history.Read(id,HistoryFilter.Create(from,to,sensors,bucket),ct)) : Results.NotFound()).WithTags("History");
        station.MapGet("/daily", async (string id, DateTimeOffset? from, DateTimeOffset? to, string? sensors, string? timezone,
            Database db, History history, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
            await Visible(id,db,user,config,ct) is not null
                ? Results.Ok(await history.Daily(id,HistoryFilter.Create(from,to,sensors,"auto"),timezone,ct)) : Results.NotFound()).WithTags("History");
        station.MapGet("/cooling", async (string id, DateTimeOffset? from, DateTimeOffset? to, string? bucket,
            Database db, History history, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
            await Visible(id,db,user,config,ct) is { } s
                ? Results.Ok(await history.Cooling(s,HistoryFilter.Create(from,to,null,bucket),ct)) : Results.NotFound()).WithTags("History");
        station.MapGet("/export/{format}", async (string id, string format, DateTimeOffset? from, DateTimeOffset? to, string? sensors,
            Database db, History history, ClaimsPrincipal user, IConfiguration config, HttpContext http, CancellationToken ct) =>
        {
            if (await Visible(id,db,user,config,ct) is null) { http.Response.StatusCode=404; return; }
            await history.Export(http,id,HistoryFilter.Create(from,to,sensors,"raw"),format,ct);
        }).WithTags("History");
        station.MapGet("/observations", async (string id, DateTimeOffset? before, Database db, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
            await Visible(id,db,user,config,ct) is not null
                ? Results.Ok(await db.Observations(id,DateTime.UnixEpoch,before?.UtcDateTime ?? DateTime.UtcNow.AddMinutes(2),100,ct))
                : Results.NotFound()).WithTags("Journal");
        station.MapPost("/observations", CreateObservation).RequireAuthorization("account").WithTags("Journal")
            .Accepts<IFormFile>("multipart/form-data");
        station.MapGet("/photos/{photo:guid}", async (string id, Guid photo, Database db, ClaimsPrincipal user, IConfiguration config, CancellationToken ct) =>
        {
            if (await Visible(id,db,user,config,ct) is null) return Results.NotFound();
            var file = (await db.Query("""
                select p.media_type,p.content from photos p join observations o on o.id=p.observation_id where o.station_id=$1 and p.id=$2
                """, r=>(Type:r.GetString(0),Data:(byte[])r[1]),ct,id,photo)).SingleOrDefault();
            return file.Data is null ? Results.NotFound() : Results.File(file.Data,file.Type);
        }).WithTags("Journal");
        return api;
    }

    private static async Task<IResult> CreateObservation(string id, Database db, ClaimsPrincipal user,
        IConfiguration config, HttpRequest request, CancellationToken ct)
    {
        if (await Visible(id,db,user,config,ct) is null) return Results.NotFound();
        if (!request.HasFormContentType) throw new InputError("invalidObservation");
        var form = await request.ReadFormAsync(ct);
        var title = form["title"].ToString().Trim();
        var notes = form["notes"].ToString().Trim();
        var category = form["category"].ToString();
        var at = DateTime.UtcNow;
        if (form.TryGetValue("at",out var date) && !string.IsNullOrEmpty(date) &&
            (!DateTimeOffset.TryParse(date,System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AssumeUniversal,out var stamp) || (at=stamp.UtcDateTime) < DateTime.UnixEpoch ||
                at > DateTime.UtcNow.AddMinutes(1))) throw new InputError("invalidTimestamp");
        if (!Rules.Label(title,160) || !Rules.Short(notes,6000) || !Rules.Categories.Contains(category) ||
            form.Files.Count > 4 || form.Files.Sum(f=>f.Length) > 8 * 1024 * 1024) throw new InputError("invalidObservation");
        var files = new List<(string,byte[])>();
        foreach (var file in form.Files)
        {
            using var buffer = new MemoryStream((int)file.Length);
            await file.CopyToAsync(buffer,ct);
            var bytes = buffer.ToArray();
            var type = ImageType(bytes);
            if (type is null) throw new InputError("invalidPhoto");
            files.Add((type,bytes));
        }
        var observation = Guid.NewGuid();
        await using var conn = await db.Source.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);
        await using (var command = Database.Command(conn,"""
            insert into observations(id,station_id,category,title,notes,at,author) values($1,$2,$3,$4,$5,$6,$7)
            """,observation,id,category,title,notes,at,user.Identity!.Name!)) await command.ExecuteNonQueryAsync(ct);
        foreach (var (type,bytes) in files)
        {
            await using var command = Database.Command(conn,"insert into photos(observation_id,media_type,content) values($1,$2,$3)",observation,type,bytes);
            await command.ExecuteNonQueryAsync(ct);
        }
        await tx.CommitAsync(ct);
        return Results.Created($"/api/stations/{id}/observations",new { Id=observation });
    }

    private static string? ImageType(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length >= 4 && bytes[0]==255 && bytes[1]==216 && bytes[2]==255) return "image/jpeg";
        if (bytes.StartsWith(new byte[]{137,80,78,71,13,10,26,10})) return "image/png";
        if (bytes.Length > 12 && bytes[..4].SequenceEqual("RIFF"u8) && bytes[8..12].SequenceEqual("WEBP"u8)) return "image/webp";
        return null;
    }
}
