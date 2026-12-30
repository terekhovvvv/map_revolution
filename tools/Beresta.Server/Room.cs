using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

sealed class RoomDirectory
{
    readonly Dictionary<string, Room> rooms = new() { [""] = new Room() };

    public Room? Find(string code)
    {
        lock (rooms)
        {
            if (!rooms.TryGetValue(code, out var room)) return null;
            if (code == "" || !room.Expired) return room;
            rooms.Remove(code);
            return null;
        }
    }

    public string? Add(Room room)
    {
        lock (rooms)
        {
            foreach (var item in rooms.ToArray())
                if (item.Key != "" && item.Value.Expired) rooms.Remove(item.Key);
            if (rooms.Count > 100) return null;
            string code;
            do { code = RandomNumberGenerator.GetInt32(100000, 1000000).ToString(); }
            while (!rooms.TryAdd(code, room));
            return code;
        }
    }
}

sealed class Room
{
    readonly Lock gate = new();
    readonly Dictionary<int, string> members = [];
    readonly Dictionary<string, JsonElement> pointers = [];
    DateTime lastActive = DateTime.UtcNow;
    int connections, revision, rosterVersion, pointerVersion;
    readonly int pageCount;
    readonly string? project;
    string snapshot;
    public string Id { get; } = Guid.NewGuid().ToString("N");

    public Room()
    {
        snapshot = JsonSerializer.Serialize(new { session = Id, revision, markers = new int[0], shapes = new int[0] });
    }

    Room(JsonElement meta, JsonElement sheets)
    {
        project = JsonSerializer.Serialize(meta);
        pageCount = sheets.GetArrayLength();
        snapshot = JsonSerializer.Serialize(new { session = Id, revision, sheets });
    }

    public static Room? FromProject(JsonElement data)
    {
        var meta = data.Field("meta");
        var sheets = data.Field("sheets");
        return MapData.ValidProject(meta, sheets) ? new Room(meta, sheets) : null;
    }

    public bool Expired
    {
        get { lock (gate) return connections == 0 && lastActive < DateTime.UtcNow.AddHours(-12); }
    }

    // Клиенту нужна последняя версия каждого слоя, без очереди устаревших кадров.
    TaskCompletionSource changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    void Notify()
    {
        var previous = changed;
        changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
        previous.TrySetResult();
    }

    public IResult Update(JsonElement data)
    {
        if (data.Array()) return MovePointer(data);
        var sheets = data.Field("sheets");
        if (pageCount > 0 ? !MapData.ValidSheets(sheets, pageCount) : !MapData.ValidPage(data))
            return Results.BadRequest();
        var version = data.Field("revision");
        if (!version.Number() || !version.TryGetInt32(out var expected)) return Results.BadRequest();
        var next = expected + 1;
        var json = pageCount > 0
            ? JsonSerializer.Serialize(new { session = Id, revision = next, sheets })
            : JsonSerializer.Serialize(new { session = Id, revision = next,
                markers = data.Field("markers"), shapes = data.Field("shapes") });
        lock (gate)
        {
            if (data.Field("session").Text() != Id || expected != revision)
                return Results.Text(snapshot, "application/json", statusCode: 409);
            revision = next;
            snapshot = json;
            Notify();
            return Results.Json(new { revision });
        }
    }

    bool Connected(string id) => members.Values.Any(m => m.StartsWith(id + ":", StringComparison.Ordinal));

    IResult MovePointer(JsonElement data)
    {
        if (data.GetArrayLength() is not (1 or 3 or 4) || data[0].Text() is not { Length: 16 } id ||
            data.EnumerateArray().Skip(1).Any(n => !n.Number() || !n.TryGetInt32(out var x) ||
                x is < 0 or >= 1000000)) return Results.BadRequest();
        lock (gate)
        {
            if (!Connected(id)) return Results.StatusCode(403);
            if (data.GetArrayLength() == 1) pointers.Remove(id);
            else pointers[id] = data;
            pointerVersion++;
            Notify();
            return Results.NoContent();
        }
    }

    public async Task Subscribe(HttpContext ctx, CancellationToken token)
    {
        var response = ctx.Response;
        response.ContentType = "text/event-stream; charset=utf-8";
        var query = ctx.Request.Query["member"].ToString();
        int slot = -1;
        lock (gate)
        {
            connections++;
            if (Regex.IsMatch(query, @"\A[a-f0-9]{16}:.{1,40}\z"))
            {
                slot = 0;
                while (members.ContainsKey(slot)) slot++;
                members.Add(slot, query[..17] + Uri.EscapeDataString(query[17..]));
                rosterVersion++;
                Notify();
            }
        }

        Task Send(string name, string json) =>
            response.WriteAsync($"event: {name}\ndata: {json}\n\n", token);
        try
        {
            if (slot < 0 && project != null) await Send("project", project);
            int seen = -1, roster = -1, positions = -1;
            while (!token.IsCancellationRequested)
            {
                Task signal;
                string? map;
                string[]? names;
                JsonElement[]? points;
                lock (gate)
                {
                    signal = changed.Task;
                    map = seen != revision ? snapshot : null;
                    names = roster != rosterVersion ? members.Select(m => $"{m.Value}:{m.Key}").ToArray() : null;
                    points = positions != pointerVersion ? pointers.Values.ToArray() : null;
                    (seen, roster, positions) = (revision, rosterVersion, pointerVersion);
                }
                if (map != null) await Send("map", map);
                if (names != null)
                {
                    await Send("members", JsonSerializer.Serialize(names));
                    await Send("presence", names.Length.ToString());
                }
                if (points != null) await Send("pointers", JsonSerializer.Serialize(points));
                await response.Body.FlushAsync(token);
                try { await signal.WaitAsync(TimeSpan.FromSeconds(15), token); }
                catch (TimeoutException) { roster = -1; }
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        finally
        {
            lock (gate)
            {
                connections--;
                lastActive = DateTime.UtcNow;
                if (members.Remove(slot, out var member))
                {
                    var id = member[..16];
                    if (!Connected(id) && pointers.Remove(id)) pointerVersion++;
                    rosterVersion++;
                    Notify();
                }
            }
        }
    }
}
