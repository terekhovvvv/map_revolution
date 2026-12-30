using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

var port = 7100;
IPAddress? host = null;
var browser = true;
for (var i = 0; i < args.Length; i++)
{
    var option = args[i].Split('=', 2);
    string Value() => option.Length == 2 ? option[1] : ++i < args.Length ? args[i] : "";
    switch (option[0])
    {
        case "--port" or "-p" when int.TryParse(Value(), out var number) && number is > 0 and <= 65535:
            port = number;
            break;
        case "--host" when IPAddress.TryParse(Value(), out var ip):
            host = ip;
            break;
        case "--no-browser":
            browser = false;
            break;
        default:
            Console.Error.WriteLine("beresta [--host IP] [--port 7100] [--no-browser]");
            return 1;
    }
}

var root = Path.Combine(AppContext.BaseDirectory, "app");
if (!Directory.Exists(root))
    root = Path.GetFullPath("../../../../../app", AppContext.BaseDirectory);
if (!File.Exists(Path.Combine(root, "index.html")))
{
    Console.Error.WriteLine("Не найдена папка app с файлами БЕРЕСТЫ.");
    return 1;
}

var rooms = new RoomDirectory();
var lanLock = new SemaphoreSlim(1);
WebApplication? lan = null;
var local = host ?? IPAddress.Loopback;
var url = Address(local.Equals(IPAddress.Any) ? IPAddress.Loopback : local);
await using var server = CreateServer(local);
try
{
    await server.StartAsync();
    Console.WriteLine($"БЕРЕСТА — {url}/   Для остановки нажмите Ctrl+C");
    if (browser)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception ex) { Console.Error.WriteLine($"Откройте {url}/ вручную. {ex.Message}"); }
    }
    await server.WaitForShutdownAsync();
    return 0;
}
catch (IOException ex)
{
    Console.Error.WriteLine($"Не удалось запустить сервер на {url}. {ex.Message}");
    return 2;
}
finally
{
    if (lan != null)
    {
        await lan.StopAsync();
        await lan.DisposeAsync();
    }
}

string Address(IPAddress ip) => new UriBuilder("http", ip.ToString(), port).Uri.GetLeftPart(UriPartial.Authority);

WebApplication CreateServer(IPAddress address)
{
    var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions
    {
        ContentRootPath = root,
        WebRootPath = root
    });
    builder.Logging.SetMinimumLevel(LogLevel.Warning);
    builder.WebHost.ConfigureKestrel(options =>
    {
        options.Listen(address, port);
        options.Limits.MaxRequestBodySize = MapData.ProjectLimit;
        options.AddServerHeader = false;
    });
    var app = builder.Build();
    app.Use(async (context, next) =>
    {
        if (context.Request.Path.Value is "/" or "/shared")
            context.Request.Path = "/index.html";
        if (context.Request.Path.StartsWithSegments("/api"))
        {
            context.Response.Headers.CacheControl = "no-store";
            if (HttpMethods.IsPost(context.Request.Method) &&
                (!context.Request.HasJsonContentType() ||
                 context.Request.Headers.Origin != $"http://{context.Request.Host}"))
            {
                context.Response.StatusCode = 403;
                return;
            }
        }
        await next();
    });
    app.UseStaticFiles(new StaticFileOptions
    {
        OnPrepareResponse = file =>
        {
            if (Path.GetExtension(file.File.Name) is ".html" or ".css" or ".js" or ".json")
                file.Context.Response.Headers.CacheControl = "no-store";
        }
    });
    app.MapPost("/api/rooms", (HttpRequest req) => CreateRoom(req.HttpContext, false));
    app.MapPost("/api/projects", (HttpRequest req) => CreateRoom(req.HttpContext, true));
    app.MapGet("/api/rooms/{code}", (string code) =>
        rooms.Find(code) is null ? Results.NotFound() : Results.NoContent());
    app.MapGet("/api/map/{code?}", async (HttpContext ctx, string? code) =>
    {
        if (rooms.Find(code ?? "") is not { } room) { ctx.Response.StatusCode = 404; return; }
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(
            ctx.RequestAborted, app.Lifetime.ApplicationStopping);
        await room.Subscribe(ctx, cancel.Token);
    });
    app.MapPost("/api/map/{code?}", async (HttpContext ctx, string? code) =>
    {
        if (rooms.Find(code ?? "") is not { } room) return Results.NotFound();
        var body = await MapData.Read(ctx, MapData.MapLimit);
        return room.Update(body);
    });
    return app;
}

async Task<IResult> CreateRoom(HttpContext ctx, bool project)
{
    var room = project ? Room.FromProject(await MapData.Read(ctx, MapData.ProjectLimit)) : new Room();
    if (room is null) return Results.BadRequest();
    if (rooms.Add(room) is not { } code) return Results.StatusCode(503);
    var address = host == null && IPAddress.IsLoopback(ctx.Connection.LocalIpAddress!)
        ? await StartLan() : null;
    return Results.Json(new { code, session = room.Id, address }, statusCode: 201);
}

// До первой сетевой сессии открываем только loopback. У двух слушателей
// общий каталог комнат. Явный --host полностью отключает автовыбор.
async Task<string?> StartLan()
{
    await lanLock.WaitAsync();
    try
    {
        if (lan != null) return lan.Urls.FirstOrDefault();
        var addresses = NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up &&
                n.NetworkInterfaceType is not (NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel))
            .Select(n => n.GetIPProperties())
            .OrderByDescending(p => p.GatewayAddresses.Count > 0)
            .SelectMany(p => p.UnicastAddresses).Select(a => a.Address)
            .Where(ip => ip.GetAddressBytes() is [10, _, _, _] or [192, 168, _, _]
                or [172, >= 16 and <= 31, _, _]);
        foreach (var ip in addresses)
        {
            var candidate = CreateServer(ip);
            try
            {
                await candidate.StartAsync();
                lan = candidate;
                Console.WriteLine($"Вход по сети — {Address(ip)}/");
                return Address(ip);
            }
            catch (Exception e) when (e is IOException or SocketException)
            {
                await candidate.DisposeAsync();
                Console.Error.WriteLine($"Не удалось открыть {ip}. {e.Message}");
            }
        }
    }
    catch (NetworkInformationException ex) { Console.Error.WriteLine(ex.Message); }
    finally { lanLock.Release(); }
    return null;
}
