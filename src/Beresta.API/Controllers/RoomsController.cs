using System.Text.Json;
using Beresta.Application;
using Microsoft.AspNetCore.Mvc;

namespace Beresta.API.Controllers;

[ApiController]
[Route("api/rooms")]
public sealed class RoomsController(RoomService rooms, LanAccess lan) : ControllerBase
{
    [HttpGet("{code}")]
    public IActionResult Check(string code) =>
        rooms.Find(code) is null ? NotFound() : NoContent();

    [HttpPost]
    public Task<IActionResult> Create() => CreateAsync(rooms.EmptyRoom());

    [HttpPost("/api/projects")]
    [RequestSizeLimit(MapData.ProjectLimit)]
    public async Task<IActionResult> ShareProject([FromBody] JsonElement project)
    {
        var room = rooms.FromProject(project);
        return room is null ? BadRequest() : await CreateAsync(room);
    }

    async Task<IActionResult> CreateAsync(LiveRoom room)
    {
        var created = rooms.Create(room);
        if (created is null) return StatusCode(StatusCodes.Status503ServiceUnavailable);
        var address = await lan.GetInvitationAddressAsync(HttpContext.Connection.LocalIpAddress);
        return StatusCode(StatusCodes.Status201Created, new { created.Code, created.Session, address });
    }
}
