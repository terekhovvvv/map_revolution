using System.Text.Json;
using Beresta.Application;
using Microsoft.AspNetCore.Mvc;

namespace Beresta.API.Results;

// MVC выполняет этот результат после проверки комнаты. Подписка существует
// до отключения браузера или остановки соответствующего слушателя Kestrel.
sealed class RoomStreamResult(LiveRoom room, MemberIdentity? member, CancellationToken stopping)
    : ActionResult
{
    public override async Task ExecuteResultAsync(ActionContext context)
    {
        var http = context.HttpContext;
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(http.RequestAborted, stopping);
        var token = cancel.Token;
        var response = http.Response;
        response.ContentType = "text/event-stream; charset=utf-8";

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
