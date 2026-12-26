using System.Text.Json.Serialization;
using Serilog;
using TeamOps.Api.Data;
using TeamOps.Api.Options;
using TeamOps.Api.Services;

var builder = WebApplication.CreateBuilder(args);

// ---------- logging: Serilog -> console + rolling daily file under <content root>/logs ----------
var logDirectory = Path.Combine(builder.Environment.ContentRootPath, "logs");
builder.Host.UseSerilog((ctx, services, lc) => lc
    .ReadFrom.Configuration(ctx.Configuration)
    .Enrich.FromLogContext()
    .WriteTo.Console()
    .WriteTo.File(
        path: Path.Combine(logDirectory, "teamops-.log"),
        rollingInterval: RollingInterval.Day,
        retainedFileCountLimit: 30,
        fileSizeLimitBytes: 10 * 1024 * 1024,
        rollOnFileSizeLimit: true,
        shared: true,
        outputTemplate: "{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz} [{Level:u3}] {Message:lj}{NewLine}{Exception}"));

// ---------- options ----------
builder.Services.Configure<AdoOptions>(builder.Configuration.GetSection(AdoOptions.Section));
builder.Services.Configure<MonitorOptions>(builder.Configuration.GetSection(MonitorOptions.Section));

// ---------- data access (ADO.NET + stored procedures) ----------
builder.Services.AddSingleton<Db>();
builder.Services.AddSingleton<TeamRepository>();
builder.Services.AddSingleton<ResourceRepository>();
builder.Services.AddSingleton<WorkItemRepository>();
builder.Services.AddSingleton<SyncLogRepository>();
builder.Services.AddSingleton<WorkItemLinkRepository>();
builder.Services.AddSingleton<PlanRepository>();
builder.Services.AddSingleton<ChangeRepository>();

// ---------- services ----------
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddHttpClient<AdoClient>(c => c.Timeout = TimeSpan.FromSeconds(100));
builder.Services.AddSingleton<ExcelService>();
builder.Services.AddSingleton<LogService>();
builder.Services.AddMemoryCache();
builder.Services.AddScoped<DirectoryService>();
builder.Services.AddScoped<SyncService>();
builder.Services.AddScoped<PlanService>();
builder.Services.AddScoped<PlannedLoadService>();
builder.Services.AddScoped<MonitorService>();
builder.Services.AddHostedService<AutoRefreshService>();

builder.Services.AddExceptionHandler<GlobalExceptionHandler>();
builder.Services.AddProblemDetails();

builder.Services.AddControllers().AddJsonOptions(o =>
    o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter()));

// The Angular dev server proxies /api, but allow it directly as well.
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins("http://localhost:4200", "http://127.0.0.1:4200")
    .AllowAnyHeader().AllowAnyMethod()));

var app = builder.Build();

// Request logging must wrap the exception handler so it logs the final status (e.g. 400), not the raw exception.
app.UseSerilogRequestLogging();
app.UseExceptionHandler();
app.UseCors();

// Serve the built Angular app when it has been copied to wwwroot (production-style run).
if (Directory.Exists(Path.Combine(app.Environment.ContentRootPath, "wwwroot")))
{
    app.UseDefaultFiles();
    app.UseStaticFiles();
    app.MapFallbackToFile("index.html");
}

app.MapControllers();

try
{
    Log.Information("TeamOps API starting. Logs: {LogDirectory}", logDirectory);
    app.Run();
}
finally
{
    Log.CloseAndFlush();
}
