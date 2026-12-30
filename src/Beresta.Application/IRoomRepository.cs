namespace Beresta.Application;

public interface IRoomRepository
{
    LiveRoom? Find(string code);
    string? Add(LiveRoom room);
}
