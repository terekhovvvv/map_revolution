// dotnet run --file tools/tests/room_rules.cs
#:project ../../src/Beresta.Domain/Beresta.Domain.csproj
using Beresta.Domain;

static void Check(bool success, string message)
{
    if (!success) throw new InvalidOperationException(message);
    Console.WriteLine("✓ " + message);
}

var room = new Room();
Check(room.Commit(room.Id, 0) == EditResult.Accepted && room.Revision == 1, "Первая запись");
Check(room.Commit(room.Id, 0) == EditResult.Conflict && room.Commit("other", 1) == EditResult.Conflict
      && room.Revision == 1, "Чужая сессия и устаревшая версия не меняют карту");

var a = room.Join("a", "Иванов");
var b = room.Join("b", "Петров");
Check(a.ColorSlot != b.ColorSlot, "Участники получают разные номера цветов");
Check(room.MovePointer("c", new("c", 1, 2, 0)) == EditResult.NotConnected &&
      room.MovePointer("a", new("b", 1, 2, 0)) == EditResult.Invalid &&
      room.MovePointer("a", new("a", -1, 2, 0)) == EditResult.Invalid, "Проверка владельца и координат указки");
room.MovePointer("a", new("a", 1, 2, 0));
var reconnect = room.Join("a", "Иванов");
room.Leave(a);
Check(room.Pointers.Count == 1, "Прежнее подключение закрылось после повторного входа");
var c = room.Join("c", "Сидоров");
room.Leave(a);
Check(c.ColorSlot == a.ColorSlot && room.Participants.Contains(c), "Повторный выход не затрагивает нового участника");
room.Leave(reconnect);
Check(room.Pointers.Count == 0 && room.Revision == 1, "Указка исчезает без изменения версии карты");
