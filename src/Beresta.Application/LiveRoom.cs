using System.Runtime.CompilerServices;
using System.Text.Json;
using Beresta.Domain;

namespace Beresta.Application;

public sealed record MemberIdentity(string Id, string Name);
public sealed record RoomChanges(string? Map, Participant[]? Participants, Pointer[]? Pointers);
public sealed record UpdateResult(EditResult Result, int? Revision = null, string? Snapshot = null);

// Снимок хранится в сериализованном виде один раз на версию для всех слушателей.
// Обновление версии, замена снимка и пробуждение слушателей атомарны.
public sealed class LiveRoom
{
    readonly Lock gate = new();
    readonly Room room = new();
    readonly TimeProvider clock;
    TaskCompletionSource changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    DateTimeOffset lastActive;
    int connections;
    string snapshot;

    public string Id => room.Id;
    public int PageCount { get; }
    public string? Project { get; }

    public static LiveRoom Empty(TimeProvider clock) => new(clock, 0, null,
        session => JsonSerializer.Serialize(new { session, revision = 0, markers = Array.Empty<int>(), shapes = Array.Empty<int>() }));

    internal LiveRoom(TimeProvider clock, int pageCount, string? project, Func<string, string> initial)
    {
        this.clock = clock;
        lastActive = clock.GetUtcNow();
        PageCount = pageCount;
        Project = project;
        snapshot = initial(Id);
    }

    public bool Expired
    {
        get { lock (gate) return connections == 0 && clock.GetUtcNow() - lastActive > TimeSpan.FromHours(12); }
    }

    void Notify()
    {
        var previous = changed;
        changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
        previous.TrySetResult();
    }

    internal UpdateResult Commit(string? id, int expected, string next)
    {
        lock (gate)
        {
            var result = room.Commit(id, expected);
            if (result == EditResult.Conflict) return new(result, room.Revision, snapshot);
            snapshot = next;
            Notify();
            return new(result, room.Revision);
        }
    }

    internal UpdateResult MovePointer(string id, Pointer? position)
    {
        lock (gate)
        {
            var result = room.MovePointer(id, position);
            if (result == EditResult.Accepted) Notify();
            return new(result);
        }
    }

    // Медленные клиенты получают последние изменения без очереди промежуточных кадров.
    public async IAsyncEnumerable<RoomChanges> Subscribe(MemberIdentity? identity,
        [EnumeratorCancellation] CancellationToken token)
    {
        Participant? member;
        lock (gate)
        {
            member = identity == null ? null : room.Join(identity.Id, identity.Name);
            connections++;
            if (member != null) Notify();
        }
        try
        {
            int seen = -1, roster = -1, positions = -1;
            while (!token.IsCancellationRequested)
            {
                Task signal;
                RoomChanges changes;
                lock (gate)
                {
                    signal = changed.Task;
                    changes = new(
                        seen != room.Revision ? snapshot : null,
                        roster != room.RosterVersion ? room.Participants.ToArray() : null,
                        positions != room.PointerVersion ? room.Pointers.ToArray() : null);
                    (seen, roster, positions) = (room.Revision, room.RosterVersion, room.PointerVersion);
                }
                yield return changes;
                try { await signal.WaitAsync(TimeSpan.FromSeconds(15), clock, token); }
                catch (TimeoutException) { roster = -1; }
            }
        }
        finally
        {
            lock (gate)
            {
                connections--;
                lastActive = clock.GetUtcNow();
                if (member != null)
                {
                    room.Leave(member);
                    Notify();
                }
            }
        }
    }
}
