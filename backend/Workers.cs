using System.Net.Http.Json;
using System.Text.Json;

namespace Taiga;

public sealed class StationPolling(Database db, Telemetry telemetry, IHttpClientFactory clients, ILogger<StationPolling> log) : BackgroundService
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string,bool> _reachable = new();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        do
        {
            try
            {
                var due = await db.Query("""
                    select id,poll_url from stations where not demo and poll_url is not null
                    and (last_poll is null or last_poll < now()-make_interval(secs=>poll_seconds))
                    order by last_poll nulls first limit 32
                    """,r=>(Id:r.GetString(0),Url:r.GetString(1)),stoppingToken);
                await Parallel.ForEachAsync(due,new ParallelOptions { CancellationToken=stoppingToken,MaxDegreeOfParallelism=8 },
                    async (source,ct)=>await Poll(source.Id,source.Url,ct));
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            { log.LogError(e,"Unable to run station polling cycle"); }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task Poll(string id, string url, CancellationToken ct)
    {
        var claimed = await db.Execute("""
            update stations set last_poll=now() where id=$1 and poll_url=$2
            and (last_poll is null or last_poll < now()-make_interval(secs=>poll_seconds))
            """,ct,id,url);
        if (claimed == 0) return;
        try
        {
            if (!Rules.LanUrl(url,"http","https")) throw new InputError("invalidPollUrl");
            using var client = clients.CreateClient("stations");
            client.MaxResponseContentBufferSize = 128 * 1024;
            using var response = await client.GetAsync(url,HttpCompletionOption.ResponseContentRead,ct);
            response.EnsureSuccessStatusCode();
            var packet = await response.Content.ReadFromJsonAsync<Packet>(cancellationToken:ct) ?? throw new InputError("invalidPacket");
            var station = await db.Station(id,ct) ?? throw new InputError("unknownStation");
            await telemetry.Ingest(station,packet,ct);
            if (_reachable.TryGetValue(id,out var before) && !before) await db.Log(id,"info","poll-recovered","HTTP",ct);
            _reachable[id] = true;
        }
        catch (Exception e) when (!ct.IsCancellationRequested && e is HttpRequestException or TaskCanceledException or JsonException or InputError)
        {
            if (!_reachable.TryGetValue(id,out var before) || before)
                await db.Log(id,"warning","poll-failed",e is InputError ? e.Message : e.GetType().Name,ct);
            _reachable[id] = false;
        }
    }
}

public sealed class Retention(Database db, ILogger<Retention> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        do
        {
            try
            {
                await db.Execute("""
                    delete from readings r using stations s where r.station_id=s.id and r.at < now()-make_interval(days=>s.retention_days);
                    delete from technical_log where at < now()-interval '90 days';
                    """,ct);
            }
            catch (Exception e) when (!ct.IsCancellationRequested) { log.LogError(e,"Data retention job failed"); }
        }
        while (await timer.WaitForNextTickAsync(ct));
    }
}
