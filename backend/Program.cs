using Microsoft.AspNetCore.DataProtection;
using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;
using Npgsql;
using Taiga;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;
builder.Logging.ClearProviders();
builder.Logging.AddSimpleConsole();
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 10 * 1024 * 1024);
var connectionString = config.GetConnectionString("Taiga") ?? new NpgsqlConnectionStringBuilder
{
    Host = config["Taiga:DatabaseHost"] ?? "localhost",
    Port = config.GetValue("Taiga:DatabasePort",5432),
    Database = config["Taiga:DatabaseName"] ?? "taiga",
    Username = config["Taiga:DatabaseUser"] ?? "taiga",
    Password = config["Taiga:DatabasePassword"],
    Timeout = 5, CommandTimeout = 30
}.ConnectionString;
builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(connectionString));
builder.Services.AddSingleton<Database>();
builder.Services.AddSingleton<Telemetry>();
builder.Services.AddSingleton<History>();
builder.Services.AddSingleton<PasswordHasher<string>>();
builder.Services.AddSingleton(new DummyHash());
builder.Services.AddHttpClient("stations", client => client.Timeout = TimeSpan.FromSeconds(8))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false, UseCookies = false });
builder.Services.AddHostedService<StationPolling>();
builder.Services.AddHostedService<Retention>();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();
builder.Services.AddProblemDetails();
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("login", c => RateLimitPartition.GetFixedWindowLimiter(c.Connection.RemoteIpAddress?.ToString() ?? "local",
        _ => new FixedWindowRateLimiterOptions { PermitLimit=20, Window=TimeSpan.FromMinutes(1) }));
});
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
{
    options.Cookie.Name = "taiga.session";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = config.GetValue("Taiga:SecureCookies",false) ? CookieSecurePolicy.Always : CookieSecurePolicy.SameAsRequest;
    options.ExpireTimeSpan = TimeSpan.FromHours(12);
    options.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode=401; return Task.CompletedTask; };
    options.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode=403; return Task.CompletedTask; };
    options.Events.OnValidatePrincipal = async ctx =>
    {
        if (ctx.Principal?.HasClaim("demo-user","true") == true)
        {
            if (!config.GetValue("Taiga:Demo",true)) ctx.RejectPrincipal();
            return;
        }
        var id = ctx.Principal?.FindFirstValue(ClaimTypes.NameIdentifier);
        var stamp = ctx.Principal?.FindFirstValue("stamp");
        var db = ctx.HttpContext.RequestServices.GetRequiredService<Database>();
        if (!Guid.TryParse(id,out var user) || !Guid.TryParse(stamp,out var version) ||
            !(await db.Query("select exists(select 1 from app_users where id=$1 and enabled and security_stamp=$2)",
                r=>r.GetBoolean(0),ctx.HttpContext.RequestAborted,user,version)).Single()) ctx.RejectPrincipal();
    };
});
builder.Services.AddAuthorizationBuilder().AddPolicy("admin", p => p.RequireRole("admin"))
    .AddPolicy("account", p => p.RequireAuthenticatedUser().RequireAssertion(c => !c.User.HasClaim("demo-user","true")));
var keys = config["Taiga:KeyDirectory"];
if (!string.IsNullOrEmpty(keys))
{
    Directory.CreateDirectory(keys);
    Microsoft.AspNetCore.DataProtection.DataProtectionBuilderExtensions.PersistKeysToFileSystem(
        builder.Services.AddDataProtection(),new DirectoryInfo(keys));
}

var app = builder.Build();
await app.Services.GetRequiredService<Database>().Initialize(config,app.Logger,CancellationToken.None);
app.UseExceptionHandler();
app.Use(async (http,next) =>
{
    http.Response.Headers.XContentTypeOptions = "nosniff";
    if (http.Request.Path.StartsWithSegments("/api")) http.Response.Headers.CacheControl = "no-store";
    var post = HttpMethods.IsPost(http.Request.Method);
    var safe = HttpMethods.IsGet(http.Request.Method) || HttpMethods.IsHead(http.Request.Method) || HttpMethods.IsOptions(http.Request.Method);
    var telemetry = post && http.Request.Path.Value?.EndsWith("/telemetry",StringComparison.Ordinal) == true;
    if (!safe && http.Request.Path.StartsWithSegments("/api") && !telemetry && http.Request.Headers["X-Taiga-Client"] != "1")
    {
        await Results.Problem(statusCode:403,title:"clientHeaderRequired").ExecuteAsync(http);
        return;
    }
    try { await next(http); }
    catch (InputError error) when (!http.Response.HasStarted)
    { await Results.Problem(statusCode:400,title:error.Message).ExecuteAsync(http); }
    catch (PostgresException error) when (!http.Response.HasStarted && error.SqlState is "23505" or "23503")
    { await Results.Problem(statusCode:409,title:"conflict").ExecuteAsync(http); }
});
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.UseSwagger(c => c.RouteTemplate = "api/openapi/{documentName}.json");
app.UseSwaggerUI(c =>
{
    c.RoutePrefix = "api/docs";
    c.SwaggerEndpoint("../openapi/v1.json","Taiga Observatory v1");
    c.UseRequestInterceptor("(request) => { request.headers['X-Taiga-Client'] = '1'; const key = request.headers['X-Device-Key']; if (key === undefined) delete request.headers['X-Device-Key']; return request; }");
});
app.MapGet("/health/live", () => TypedResults.Ok(new { Status="ok" })).AllowAnonymous();
app.MapGet("/health/ready", async (Database db, CancellationToken ct) =>
{
    try { await db.Query("select version from schema_migrations limit 1",r=>r.GetString(0),ct); return Results.Ok(new { Status="ok" }); }
    catch (NpgsqlException) { return Results.StatusCode(503); }
}).AllowAnonymous();

var api = app.MapGroup("/api");
api.MapGet("/info", () => new { Demo=config.GetValue("Taiga:Demo",true) }).WithTags("Session");
api.MapPost("/auth/login", async (Credentials creds, Database db, PasswordHasher<string> hasher, DummyHash dummy, HttpContext http, CancellationToken ct) =>
{
    if (!Rules.Id(creds.Username) || !Rules.Label(creds.Password,256)) return Results.Unauthorized();
    var account = (await db.Query("select id,username,password_hash,role,enabled,security_stamp from app_users where username=$1",
        r=>(Id:r.GetGuid(0),Username:r.GetString(1),Hash:r.GetString(2),Role:r.GetString(3),Enabled:r.GetBoolean(4),Stamp:r.GetGuid(5)),ct,creds.Username))
        .SingleOrDefault();
    var verified = hasher.VerifyHashedPassword(creds.Username,account.Hash ?? dummy.Value,creds.Password);
    if (!account.Enabled || verified == PasswordVerificationResult.Failed) return Results.Unauthorized();
    var principal = new ClaimsPrincipal(new ClaimsIdentity(new[] {
        new Claim(ClaimTypes.NameIdentifier,account.Id.ToString()), new Claim(ClaimTypes.Name,account.Username),
        new Claim(ClaimTypes.Role,account.Role),new Claim("stamp",account.Stamp.ToString())
    },CookieAuthenticationDefaults.AuthenticationScheme));
    await http.SignInAsync(principal);
    return Results.Ok(new { account.Username,account.Role,Demo=false });
}).RequireRateLimiting("login").WithTags("Session");
api.MapPost("/auth/demo", async (HttpContext http) =>
{
    if (!config.GetValue("Taiga:Demo",true)) return Results.NotFound();
    var principal = new ClaimsPrincipal(new ClaimsIdentity(new[] {
        new Claim(ClaimTypes.Name,"demo"), new Claim(ClaimTypes.Role,"observer"), new Claim("demo-user","true")
    },CookieAuthenticationDefaults.AuthenticationScheme));
    await http.SignInAsync(principal);
    return Results.Ok(new { Username="demo",Role="observer",Demo=true });
}).RequireRateLimiting("login").WithTags("Session");
api.MapGet("/auth/me", (ClaimsPrincipal user) => new
{
    Username=user.Identity!.Name, Role=user.FindFirstValue(ClaimTypes.Role), Demo=user.HasClaim("demo-user","true")
}).RequireAuthorization().WithTags("Session");
api.MapPost("/auth/logout", async (HttpContext http) => { await http.SignOutAsync(); return Results.NoContent(); })
    .RequireAuthorization().WithTags("Session");

api.MapTelemetry();
api.MapAdministration();
app.Run();

public sealed class DummyHash
{
    public string Value { get; } = new PasswordHasher<string>().HashPassword("dummy",Rules.Key());
}
