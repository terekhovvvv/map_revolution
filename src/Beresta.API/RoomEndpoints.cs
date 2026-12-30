using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Beresta.Application;
using Beresta.Domain;

namespace Beresta.API;

sealed record LanAccess(Func<Task<string?>>? Start);

static class RoomEndpoints
{
    public static void MapRoomEndpoints(this WebApplication app)
    {
        app.MapPost("/api/rooms", (HttpContext ctx, RoomService service, LanAccess lan) =>
            CreateRoom(ctx, service, lan, service.EmptyRoom()));
        app.MapPost("/api/projects", async (HttpContext ctx, RoomService service, LanAccess lan) =>
        {
            var data = await RequestBody.Read(ctx, MapData.ProjectLimit);
            return await CreateRoom(ctx, service, lan, service.FromProject(data));
        });
        app.MapGet("/api/rooms/{code}", (string code, RoomService service) =>
            service.Find(code) is null ? Results.NotFound() : Results.NoContent());
        app.MapGet("/api/map/{code?}", Subscribe);
        app.MapPost("/api/map/{code?}", Update);
    }

    static async Task<IResult> CreateRoom(HttpContext ctx, RoomService service, LanAccess lan, LiveRoom? room)
    {
        if (room is null) return Results.BadRequest();
        if (service.Create(room) is not { } created) return Results.StatusCode(503);
        var address = lan.Start != null && ctx.Connection.LocalIpAddress is { } ip && IPAddress.IsLoopback(ip)
            ? await lan.Start() : null;
        return Results.Json(new { created.Code, created.Session, address }, statusCode: 201);
    }

    static async Task<IResult> Update(HttpContext ctx, string? code, RoomService service)
    {
        if (service.Find(code ?? "") is not { } room) return Results.NotFound();
        var result = service.Update(room, await RequestBody.Read(ctx, MapData.MapLimit));
        return result.Result switch
        {
            EditResult.Accepted when result.Revision is null => Results.NoContent(),
            EditResult.Accepted => Results.Json(new { result.Revision }),
            EditResult.NotConnected => Results.StatusCode(403),
            EditResult.Conflict => Results.Text(result.Snapshot, "application/json", statusCode: 409),
            _ => Results.BadRequest()
        };
    }

    static async Task Subscribe(HttpContext ctx, string? code, RoomService service, IHostApplicationLifetime lifetime)
    {
        if (service.Find(code ?? "") is not { } room) { ctx.Response.StatusCode = 404; return; }
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(
            ctx.RequestAborted, lifetime.ApplicationStopping);
        var token = cancel.Token;
        var response = ctx.Response;
        response.ContentType = "text/event-stream; charset=utf-8";
        var query = ctx.Request.Query["member"].ToString();
        MemberIdentity? member = Regex.IsMatch(query, @"\A[a-f0-9]{16}:.{1,40}\z")
            ? new(query[..16], query[17..]) : null;

        Task Send(string name, string json) =>
            response.WriteAsync($"event: {name}\ndata: {json}\n\n", token);
        try
        {
            if (member == null && room.Project != null) await Send("project", room.Project);
            await foreach (var changes in room.Subscribe(member, token))
            {
                if (changes.Map != null) await Send("map", changes.Map);
                if (changes.Participants is { } participants)
                {
                    var names = participants.Select(p => $"{p.Id}:{Uri.EscapeDataString(p.Name)}:{p.ColorSlot}");
                    await Send("members", JsonSerializer.Serialize(names));
                    await Send("presence", participants.Length.ToString());
                }
                if (changes.Pointers is { } points)
                {
                    var data = points.Select(p => p.Page.HasValue
                        ? new object[] { p.ParticipantId, p.X, p.Y, p.Page.Value }
                        : new object[] { p.ParticipantId, p.X, p.Y });
                    await Send("pointers", JsonSerializer.Serialize(data));
                }
                await response.Body.FlushAsync(token);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
    }
}
