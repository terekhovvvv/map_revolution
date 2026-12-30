using System.Text.Json;
using Beresta.Domain;

namespace Beresta.Application;

public sealed record CreatedRoom(string Code, string Session);

public sealed class RoomService(IRoomRepository rooms, TimeProvider clock)
{
    public LiveRoom? Find(string code) => rooms.Find(code);

    public CreatedRoom? Create(LiveRoom room) =>
        rooms.Add(room) is { } code ? new(code, room.Id) : null;

    public LiveRoom EmptyRoom() => LiveRoom.Empty(clock);

    public LiveRoom? FromProject(JsonElement data)
    {
        var meta = data.Field("meta");
        var sheets = data.Field("sheets");
        if (!MapData.ValidProject(meta, sheets)) return null;
        return new LiveRoom(clock, sheets.GetArrayLength(), JsonSerializer.Serialize(meta),
            session => JsonSerializer.Serialize(new { session, revision = 0, sheets }));
    }

    public UpdateResult Update(LiveRoom room, JsonElement data)
    {
        if (data.Array()) return MovePointer(room, data);
        var sheets = data.Field("sheets");
        if (room.PageCount > 0 ? !MapData.ValidSheets(sheets, room.PageCount) : !MapData.ValidPage(data))
            return new(EditResult.Invalid);
        var version = data.Field("revision");
        if (!version.Number() || !version.TryGetInt32(out var expected)) return new(EditResult.Invalid);
        var revision = expected + 1;
        var session = room.Id;
        var next = room.PageCount > 0
            ? JsonSerializer.Serialize(new { session, revision, sheets })
            : JsonSerializer.Serialize(new { session, revision,
                markers = data.Field("markers"), shapes = data.Field("shapes") });
        return room.Commit(data.Field("session").Text(), expected, next);
    }

    static UpdateResult MovePointer(LiveRoom room, JsonElement data)
    {
        var length = data.GetArrayLength();
        if (length is not (1 or 3 or 4) || data[0].Text() is not { Length: 16 } id ||
            data.EnumerateArray().Skip(1).Any(n => !n.Number() || !n.TryGetInt32(out _)))
            return new(EditResult.Invalid);
        Pointer? point = length == 1 ? null :
            new Pointer(id, data[1].GetInt32(), data[2].GetInt32(), length == 4 ? data[3].GetInt32() : null);
        return room.MovePointer(id, point);
    }
}
