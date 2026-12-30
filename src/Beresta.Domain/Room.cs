namespace Beresta.Domain;

public sealed record Participant(string Id, string Name, int ColorSlot);
public readonly record struct Pointer(string ParticipantId, int X, int Y, int? Page);
public enum EditResult { Accepted, Conflict, Invalid, NotConnected }

// Состояние одной комнаты. Последовательность операций обеспечивает слой Application.
public sealed class Room
{
    readonly Dictionary<int, Participant> participants = [];
    readonly Dictionary<string, Pointer> pointers = [];

    public string Id { get; } = Guid.NewGuid().ToString("N");
    public int Revision { get; private set; }
    public int RosterVersion { get; private set; }
    public int PointerVersion { get; private set; }
    public IReadOnlyCollection<Participant> Participants => participants.Values;
    public IReadOnlyCollection<Pointer> Pointers => pointers.Values;

    public EditResult Commit(string? session, int expected)
    {
        if (session != Id || expected != Revision) return EditResult.Conflict;
        Revision++;
        return EditResult.Accepted;
    }

    public Participant Join(string id, string name)
    {
        ArgumentException.ThrowIfNullOrEmpty(id);
        ArgumentException.ThrowIfNullOrEmpty(name);
        var slot = 0;
        while (participants.ContainsKey(slot)) slot++;
        var participant = new Participant(id, name, slot);
        participants.Add(slot, participant);
        RosterVersion++;
        return participant;
    }

    public void Leave(Participant participant)
    {
        if (!participants.TryGetValue(participant.ColorSlot, out var current) ||
            !ReferenceEquals(current, participant)) return;
        participants.Remove(participant.ColorSlot);
        RosterVersion++;
        // После переподключения предыдущий поток может закрыться позже нового.
        if (!Connected(participant.Id) && pointers.Remove(participant.Id)) PointerVersion++;
    }

    bool Connected(string id) => participants.Values.Any(p => p.Id == id);

    public EditResult MovePointer(string id, Pointer? position)
    {
        if (!Connected(id)) return EditResult.NotConnected;
        if (position is { } p)
        {
            if (p.ParticipantId != id || p.X is < 0 or >= 1000000 ||
                p.Y is < 0 or >= 1000000 || p.Page is < 0 or >= 1000000) return EditResult.Invalid;
            pointers[id] = p;
        }
        else pointers.Remove(id);
        PointerVersion++;
        return EditResult.Accepted;
    }
}
