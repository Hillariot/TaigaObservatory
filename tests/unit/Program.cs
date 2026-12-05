using Taiga;

var now = new DateTime(2026,1,1,0,0,0,DateTimeKind.Utc);
var sensor = new Sensor("dht","Test","","zone","humidity","%",null,20,90,true);
Reading R(double? value, bool valid = true) => Rules.Classify(new RawReading(sensor.Id,value,Valid:valid),sensor,now);
Reading Temp(double value, int offset = 0) => new("temp",now.AddSeconds(offset),"temperature","°C",value,true,"ok");

var tests = new (string Name, Func<bool> Pass)[]
{
    ("range: configured maximum", () => R(91) is { Valid:false,Quality:"range",Value:91 }),
    ("range: humidity bounds", () => R(101) is { Valid:false,Quality:"range" }),
    ("null remains missing", () => R(null) is { Valid:false,Quality:"missing",Value:null }),
    ("device errors remain distinguishable", () => R(null,false) is { Quality:"error" }),
    ("valid at inclusive limit", () => R(20) is { Valid:true,Quality:"ok" }),
    ("zero remains valid for equipment", () => Rules.Classify(new RawReading("s",0),sensor with { Metric="state",Unit="bool",Minimum=0,Maximum=1 },now).Valid),
    ("reject conflicting unit", () => Reject(()=>Rules.Classify(new RawReading("s",10,Unit:"°C"),sensor,now))),
    ("reject nonfinite measurement", () => Reject(()=>R(double.NaN))),
    ("dew point", () => Math.Abs(Rules.Dew(25,70)!.Value-19.15)<.1),
    ("dew point at saturation", () => Math.Abs(Rules.Dew(18,100)!.Value-18)<.0001),
    ("dew point absent at zero RH", () => Rules.Dew(23,0)==null),
    ("cooling measured from coolant and flow", () => Math.Abs(Rules.Cooling(Temp(17),Temp(19),new("flow",now,"flow","L/min",.6,true,"ok"),4186,1,10).Watts!.Value-83.72)<.001),
    ("no measured flow gives delta only", () => Rules.Cooling(Temp(17),Temp(19),null,4186,1,10) is { Delta:2,Watts:null }),
    ("unpaired temperatures do not yield a delta", () => Rules.Cooling(Temp(17),Temp(19,11),null,4186,1,10).Delta==null),
    ("stale flow does not yield power", () => Rules.Cooling(Temp(17),Temp(19),new("f",now.AddSeconds(12),"flow","L/min",1,true,"ok"),4186,1,10).Watts==null),
    ("zero flow yields measured zero power", () => Rules.Cooling(Temp(17),Temp(19),new("f",now,"flow","L/min",0,true,"ok"),4186,1,10).Watts==0),
    ("missing series has no statistics", () => Stats.From([]) is { Count:0,Average:null,Minimum:null,Maximum:null }),
    ("station polling accepts LAN URLs", () => Rules.LanUrl("http://192.168.0.50/telemetry","http")),
    ("station polling rejects external URLs", () => !Rules.LanUrl("http://8.8.8.8/test","http")),
    ("station polling rejects credentials", () => !Rules.LanUrl("http://user:pass@192.168.0.1/test","http")),
    ("device key comparison", () => Rules.KeyMatches(Rules.Hash("abc"),"abc") && !Rules.KeyMatches(Rules.Hash("abc"),"xyz")),
    ("history auto aggregation", () => HistoryFilter.Create(now,now.AddDays(7),"a,b,b","auto") is { Bucket:"15m", Sensors.Length:2 }),
    ("reversed history is rejected", () => Reject(()=>HistoryFilter.Create(now,now.AddDays(-1),null,null)))
};
var fails = 0;
foreach (var (name, pass) in tests)
{
    try { if (!pass()) throw new InvalidOperationException("assertion failed"); Console.WriteLine($"PASS {name}"); }
    catch (Exception e) { fails++; Console.Error.WriteLine($"FAIL {name}: {e.Message}"); }
}
Console.WriteLine($"{tests.Length-fails}/{tests.Length} unit checks passed.");
return fails == 0 ? 0 : 1;

static bool Reject(Action operation)
{
    try { operation(); return false; }
    catch (InputError) { return true; }
}
