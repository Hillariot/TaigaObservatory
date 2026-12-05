using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Taiga;

public record Station(string Id, string Name, string Location, bool Demo, int PollSeconds, int StaleSeconds,
    int RetentionDays, double HeatCapacity, double Density, DateTime? LastSeen);
public record Sensor(string Id, string Name, string Location, string Zone, string Metric, string Unit,
    string? Role, double? Minimum, double? Maximum, bool Enabled);
public record RawReading(string SensorId, double? Value, string? Metric = null, string? Unit = null,
    DateTimeOffset? At = null, bool Valid = true);
public record Packet(IReadOnlyList<RawReading> Readings, DateTimeOffset? At = null);
public record Reading(string SensorId, DateTime At, string Metric, string Unit, double? Value, bool Valid, string Quality);
public record Current(Sensor Sensor, Reading? Reading, string Status);
public record Stats(double? Average, double? Minimum, double? Maximum, int Count)
{
    public static Stats From(IEnumerable<double> source)
    {
        var values = source.ToArray();
        return values.Length == 0 ? new(null, null, null, 0) : new(values.Average(), values.Min(), values.Max(), values.Length);
    }
}
public record DerivedPoint(DateTime At, double? Delta, double? Watts);
public record Point(DateTime At, double? Average, double? Minimum, double? Maximum, long Count);
public record Series(string Id, string Name, string Metric, string Unit, List<Point> Points);
public record Equipment(string Id, string Name, string Kind, string? SensorId);
public record Camera(Guid Id, string Name, string Protocol, string SourceUrl, string? GatewayUrl);
public record Observation(Guid Id, string Category, string Title, string Notes, DateTime At, string Author, Guid[] PhotoIds);
public record User(Guid Id, string Username, string Role, bool Enabled);
public record Credentials(string Username, string Password);
public record AccountInput(string Username, string Role, bool Enabled, string? Password);
public record StationInput(string Id, string Name, string Location, string? PollUrl, int PollSeconds = 30,
    int StaleSeconds = 180, int RetentionDays = 365, double HeatCapacity = 4186, double Density = 0.997);
public record CameraInput(string Name, string Protocol, string SourceUrl, string? GatewayUrl);
public record TechEvent(long Id, DateTime At, string? StationId, string Level, string Event, string Detail);
public sealed class InputError(string code) : Exception(code);

public static partial class Rules
{
    public static readonly string[] CoolingRoles = ["window-air", "tank-air", "coolant-in", "coolant-out", "coolant-flow"];
    public static readonly string[] Kinds = ["lighting", "fogger", "pump", "fans", "cooling", "reservoir"];
    public static readonly string[] Categories = ["watering", "water-change", "lighting", "cooling", "fungi", "organisms", "moss", "maintenance"];
    public static readonly IReadOnlyDictionary<string, int> Buckets = new Dictionary<string, int>
        { ["raw"] = 0, ["5m"] = 300, ["15m"] = 900, ["1h"] = 3600, ["1d"] = 86400 };
    [GeneratedRegex(@"\A[a-z0-9][a-z0-9_-]{0,47}\z")] private static partial Regex IdPattern();
    public static bool Id(string? value) => value is not null && IdPattern().IsMatch(value);
    public static bool Label(string? value, int max = 120) => !string.IsNullOrWhiteSpace(value) && value.Length <= max;
    public static bool Short(string? value, int max = 120) => value is not null && value.Length <= max;
    public static bool Finite(double? value) => value is null || double.IsFinite(value.Value);
    public static bool Positive(double value, double max) => double.IsFinite(value) && value > 0 && value <= max;
    public static bool LanUrl(string? value, params string[] schemes)
    {
        if (value is null || value.Length > 500 || !Uri.TryCreate(value, UriKind.Absolute, out var url)
            || url.UserInfo.Length != 0 || !schemes.Contains(url.Scheme)
            || !IPAddress.TryParse(url.Host, out var ip) || ip.GetAddressBytes().Length != 4) return false;
        var a = ip.GetAddressBytes();
        return a[0] == 10 || (a[0] == 172 && a[1] is >= 16 and <= 31) || (a[0] == 192 && a[1] == 168);
    }

    public static void Check(StationInput station)
    {
        if (!Id(station.Id) || !Label(station.Name) || !Short(station.Location)
            || station.PollSeconds is < 5 or > 86400 || station.StaleSeconds is < 10 or > 604800
            || station.RetentionDays is < 1 or > 3650 || !Positive(station.HeatCapacity, 100000)
            || !Positive(station.Density, 100) || (station.PollUrl is not null && !LanUrl(station.PollUrl, "http", "https")))
            throw new InputError("invalidStation");
    }

    public static void Check(Sensor sensor)
    {
        var metricUnit = sensor.Metric switch
        {
            "temperature" => sensor.Unit == "°C",
            "humidity" => sensor.Unit == "%",
            "flow" => sensor.Unit == "L/min",
            "state" => sensor.Unit == "bool",
            _ => Label(sensor.Unit, 24)
        };
        var roleMetric = sensor.Role switch
        {
            null => true,
            "coolant-flow" => sensor.Metric == "flow",
            "window-air" or "tank-air" or "coolant-in" or "coolant-out" => sensor.Metric == "temperature",
            _ => false
        };
        if (!Id(sensor.Id) || !Label(sensor.Name) || !Short(sensor.Location) || !Short(sensor.Zone, 48)
            || !Id(sensor.Metric) || !metricUnit || !roleMetric || !Finite(sensor.Minimum) || !Finite(sensor.Maximum)
            || sensor.Minimum > sensor.Maximum) throw new InputError("invalidSensor");
    }

    public static Reading Classify(RawReading data, Sensor sensor, DateTime at)
    {
        var value = data.Value;
        if ((data.Metric is not null && data.Metric != sensor.Metric) || (data.Unit is not null && data.Unit != sensor.Unit)
            || !Finite(value)) throw new InputError("invalidReading");
        var physical = sensor.Metric switch
        {
            "humidity" => value is >= 0 and <= 100,
            "flow" => value >= 0,
            "state" => value is 0 or 1,
            _ => true
        };
        var quality = value is null ? data.Valid ? "missing" : "error"
            : !data.Valid ? "error"
            : !physical || value < sensor.Minimum || value > sensor.Maximum ? "range" : "ok";
        return new(sensor.Id, at, sensor.Metric, sensor.Unit, value, quality == "ok", quality);
    }

    public static double? Dew(double? temperature, double? humidity)
    {
        if (temperature is not { } t || t is <= -100 or >= 100 || humidity is not (> 0 and <= 100)) return null;
        var gamma = Math.Log(humidity.Value / 100) + 17.62 * t / (243.12 + t);
        return 243.12 * gamma / (17.62 - gamma);
    }

    public static DerivedPoint Cooling(Reading? input, Reading? output, Reading? flow, double capacity, double density, int tolerance)
    {
        var at = new[] { input?.At, output?.At, flow?.At }.Max() ?? default;
        if (input is not { Valid: true, Value: { } i } || output is not { Valid: true, Value: { } o }
            || Math.Abs((input.At - output.At).TotalSeconds) > tolerance) return new(at, null, null);
        var delta = o - i;
        if (flow is not { Valid: true, Value: >= 0 }
            || Math.Abs((input.At - flow.At).TotalSeconds) > tolerance
            || Math.Abs((output.At - flow.At).TotalSeconds) > tolerance) return new(at, delta, null);
        return new(at, delta, flow.Value.Value * density / 60 * capacity * delta);
    }

    public static string Key() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
    public static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    public static bool KeyMatches(string expected, string provided) =>
        provided.Length is > 0 and <= 128 && CryptographicOperations.FixedTimeEquals(Convert.FromHexString(expected), Convert.FromHexString(Hash(provided)));
    public static string Csv(string? value) => "\"" + (value ?? "").Replace("\"", "\"\"") + "\"";
    public static string Number(double? value) => value?.ToString("R", CultureInfo.InvariantCulture) ?? "";
}
