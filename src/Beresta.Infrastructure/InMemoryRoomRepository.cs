using System.Security.Cryptography;
using Beresta.Application;

namespace Beresta.Infrastructure;

public sealed class InMemoryRoomRepository(TimeProvider clock) : IRoomRepository
{
    readonly Dictionary<string, LiveRoom> rooms = new() { [""] = LiveRoom.Empty(clock) };

    public LiveRoom? Find(string code)
    {
        lock (rooms)
        {
            if (!rooms.TryGetValue(code, out var room)) return null;
            if (code == "" || !room.Expired) return room;
            rooms.Remove(code);
            return null;
        }
    }

    public string? Add(LiveRoom room)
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
