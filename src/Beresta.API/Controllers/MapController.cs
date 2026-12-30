using System.Text.Json;
using System.Text.RegularExpressions;
using Beresta.API.Results;
using Beresta.Application;
using Beresta.Domain;
using Microsoft.AspNetCore.Mvc;

namespace Beresta.API.Controllers;

[ApiController]
[Route("api/map/{code?}")]
public sealed class MapController(RoomService rooms, IHostApplicationLifetime lifetime) : ControllerBase
{
    [HttpGet]
    public IActionResult Subscribe([FromRoute] string? code, [FromQuery] string? member)
    {
        var room = rooms.Find(code ?? "");
        if (room is null) return NotFound();
        MemberIdentity? identity = member != null && Regex.IsMatch(member, @"\A[a-f0-9]{16}:.{1,40}\z")
            ? new(member[..16], member[17..]) : null;
        return new RoomStreamResult(room, identity, lifetime.ApplicationStopping);
    }

    [HttpPost]
    [RequestSizeLimit(MapData.MapLimit)]
    public IActionResult Update([FromRoute] string? code, [FromBody] JsonElement data)
    {
        var room = rooms.Find(code ?? "");
        if (room is null) return NotFound();
        var result = rooms.Update(room, data);
        return result.Result switch
        {
            EditResult.Accepted when result.Revision is null => NoContent(),
            EditResult.Accepted => Ok(new { result.Revision }),
            EditResult.NotConnected => StatusCode(StatusCodes.Status403Forbidden),
            // Снимок уже сериализован. Клиенту нужен JSON-объект, а не строка.
            EditResult.Conflict => new ContentResult
            {
                Content = result.Snapshot, ContentType = "application/json",
                StatusCode = StatusCodes.Status409Conflict
            },
            _ => BadRequest()
        };
    }
}
