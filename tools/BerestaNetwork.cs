// Сетевые занятия. Всё состояние живёт в процессе лаунчера.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;
using System.Xml;
using System.Xml.Linq;

partial class BerestaLauncher {
    static int serverPort;
    static bool autoLan;
    static string lanUrl;

    // При обычном запуске до создания занятия слушаем только loopback.
    // Явный --host всегда сохраняет выбранную пользователем привязку.
    static bool PrivateV4(IPAddress ip) {
        if (ip.AddressFamily != AddressFamily.InterNetwork) return false;
        byte[] b = ip.GetAddressBytes();
        return b[0] == 10 || (b[0] == 192 && b[1] == 168) ||
               (b[0] == 172 && b[1] >= 16 && b[1] <= 31);
    }

    static void StartLan() {
        if (!autoLan || lanUrl != null) return;
        try {
            var adapters = NetworkInterface.GetAllNetworkInterfaces()
                .Where(n => n.OperationalStatus == OperationalStatus.Up &&
                    n.NetworkInterfaceType != NetworkInterfaceType.Loopback &&
                    n.NetworkInterfaceType != NetworkInterfaceType.Tunnel)
                .Select(n => n.GetIPProperties())
                .OrderByDescending(p => p.GatewayAddresses.Count > 0);
            foreach (var adapter in adapters) {
                foreach (var entry in adapter.UnicastAddresses) {
                    var ip = entry.Address;
                    if (!PrivateV4(ip)) continue;
                    var listener = new TcpListener(ip, serverPort);
                    try { listener.Start(); }
                    catch (SocketException) { continue; }
                    var thread = new Thread(delegate() { AcceptClients(listener); });
                    thread.IsBackground = true;
                    thread.Start();
                    lanUrl = "http://" + ip + ":" + serverPort;
                    Console.WriteLine("   Вход по сети: " + lanUrl + "/");
                    return;
                }
            }
        } catch (Exception e) {
            Console.WriteLine("   Сеть недоступна: " + e.Message);
        }
    }

    sealed class Room {
        public readonly string Id = Guid.NewGuid().ToString("N");
        public int Revision, Count, PresenceVersion, PointerVersion;
        public readonly Dictionary<string, string> Pointers = new Dictionary<string, string>();
        public readonly List<string> Members = new List<string>();
        public DateTime LastActive = DateTime.UtcNow;
        public string Snapshot, Meta;
        public int PageCount;
        public Room() {
            Snapshot = "{\"session\":\"" + Id + "\",\"revision\":0,\"markers\":[],\"shapes\":[]}";
        }
    }

    static readonly Dictionary<string, Room> rooms = new Dictionary<string, Room> {
        { "", new Room() }
    };
    static readonly Random codes = new Random();

    static void Send(NetworkStream ns, string text) {
        byte[] bytes = Encoding.UTF8.GetBytes(text);
        ns.Write(bytes, 0, bytes.Length);
    }

    static void Json(NetworkStream ns, string status, string body) {
        Send(ns, "HTTP/1.1 " + status + "\r\nCache-Control: no-store\r\n" +
            "Content-Type: application/json; charset=utf-8\r\nConnection: close\r\nContent-Length: " +
            Encoding.UTF8.GetByteCount(body) + "\r\n\r\n" + body);
    }

    static void NetworkApi(TcpClient client, NetworkStream ns, string method, string path,
                           string head, byte[] initial) {
        var headers = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        foreach (var line in head.Split(new[] { "\r\n" }, StringSplitOptions.None).Skip(1)) {
            int sep = line.IndexOf(':');
            if (sep > 0) headers[line.Substring(0, sep)] = line.Substring(sep + 1).Trim();
        }
        string origin, host, mime;
        if (method != "GET" && (method != "POST" ||
            !headers.TryGetValue("Content-Type", out mime) || mime != "application/json" ||
            !headers.TryGetValue("Origin", out origin) || !headers.TryGetValue("Host", out host) ||
            origin != "http://" + host || headers.ContainsKey("Transfer-Encoding"))) {
            WriteError(ns, 403, "Forbidden"); return;
        }
        Room room;
        Room project = null;
        if (path == "/api/projects" && method == "POST") {
            byte[] body = ReadBody(ns, headers, initial, 16 * 1024 * 1024);
            if (body == null) return;
            try {
                var root = ReadJson(body);
                var meta = root.Element("meta");
                var sheets = root.Element("sheets");
                if (!Is(meta, "object") || !Is(meta.Element("pages"), "array") ||
                    !Is(meta.Element("symbols"), "array")) throw new FormatException();
                int count = meta.Element("pages").Elements().Count();
                if (count == 0 || !ValidSheets(sheets, count)) throw new FormatException();
                project = new Room { PageCount = count };
                meta.Name = "root";
                project.Meta = WriteJson(meta);
                var snapshot = ReadJson(Encoding.UTF8.GetBytes(project.Snapshot));
                snapshot.Element("markers").Remove();
                snapshot.Element("shapes").Remove();
                snapshot.Add(sheets);
                project.Snapshot = WriteJson(snapshot);
            } catch (Exception) { WriteError(ns, 400, "Bad Request"); return; }
        }
        string created = null;
        bool check = path.StartsWith("/api/rooms/", StringComparison.Ordinal);
        lock (rooms) {
            foreach (var item in rooms.ToArray()) {
                if (item.Key.Length == 0) continue;
                lock (item.Value) {
                    if (item.Value.Count == 0 && item.Value.LastActive < DateTime.UtcNow.AddHours(-12))
                        rooms.Remove(item.Key);
                }
            }
            if (project != null || (path == "/api/rooms" && method == "POST")) {
                if (rooms.Count > 100) { WriteError(ns, 503, "Full"); return; }
                StartLan();
                do { created = codes.Next(100000, 1000000).ToString(); } while (rooms.ContainsKey(created));
                rooms[created] = room = project ?? new Room();
            } else {
                string key = path == "/api/map" ? "" :
                    check || path.StartsWith("/api/map/", StringComparison.Ordinal)
                    ? path.Substring(path.LastIndexOf('/') + 1) : "-";
                if ((key.Length == 0 && path != "/api/map") || !rooms.TryGetValue(key, out room)) {
                    WriteError(ns, 404, "Not Found"); return;
                }
                if (!check && method == "GET") {
                    lock (room) { room.Count++; Monitor.PulseAll(room); }
                }
            }
        }
        if (created != null) {
            string address = IPAddress.IsLoopback(((IPEndPoint)client.Client.LocalEndPoint).Address)
                ? lanUrl : null;
            Json(ns, "201 Created", "{\"code\":\"" + created + "\",\"session\":\"" + room.Id + "\",\"address\":\"" + address + "\"}");
        } else if (check) {
            Json(ns, "204 No Content", "");
        } else if (method == "GET") {
            string member = null;
            var target = head.Split(' ')[1].Split('?');
            if (target.Length == 2 && System.Text.RegularExpressions.Regex.IsMatch(target[1],
                    @"^member=[a-f0-9]{16}:[A-Za-z0-9%._~!*'()-]{1,480}$")) {
                member = target[1].Substring(7);
                lock (room) {
                    // Закрепляем за подключением первый свободный номер в сессии.
                    var taken = new HashSet<int>(room.Members.Select(m =>
                        int.Parse(m.Substring(m.LastIndexOf(':') + 1), CultureInfo.InvariantCulture)));
                    int slot = 0;
                    while (taken.Contains(slot)) slot++;
                    member += ":" + slot.ToString(CultureInfo.InvariantCulture);
                    room.Members.Add(member);
                    room.PresenceVersion++;
                    Monitor.PulseAll(room);
                }
            }
            Subscribe(client, ns, room, member);
        } else {
            byte[] data = ReadBody(ns, headers, initial, 2097152);
            if (data == null) return;
            if (data[0] == '[' && data.Length < 64) UpdatePointer(ns, room, Encoding.ASCII.GetString(data));
            else UpdateMap(ns, room, data);
        }
    }

    static byte[] ReadBody(NetworkStream ns, Dictionary<string,string> headers, byte[] initial, int limit) {
        string length;
        int size;
        if (!headers.TryGetValue("Content-Length", out length) || !int.TryParse(length, out size) ||
            size <= 0 || size < initial.Length) { WriteError(ns, 400, "Bad Request"); return null; }
        if (size > limit) { WriteError(ns, 413, "Too Large"); return null; }
        byte[] data = new byte[size];
        initial.CopyTo(data, 0);
        for (int offset = initial.Length; offset < size;) {
            int n = ns.Read(data, offset, size - offset);
            if (n == 0) return null;
            offset += n;
        }
        return data;
    }

    // Короткое сообщение [id,x,y] или [id] передаётся отдельно от снимков карты.
    static void UpdatePointer(NetworkStream ns, Room room, string data) {
        var match = System.Text.RegularExpressions.Regex.Match(data,
            @"\A\[""([a-f0-9]{16})""(,(?:0|[1-9][0-9]{0,5}),(?:0|[1-9][0-9]{0,5})(?:,(?:0|[1-9][0-9]{0,5}))?)?\]\z");
        if (!match.Success) { WriteError(ns, 400, "Bad Request"); return; }
        string id = match.Groups[1].Value;
        lock (room) {
            if (!room.Members.Any(m => m.StartsWith(id + ":", StringComparison.Ordinal))) {
                WriteError(ns, 403, "Forbidden"); return;
            }
            if (match.Groups[2].Success) room.Pointers[id] = data;
            else room.Pointers.Remove(id);
            room.PointerVersion++;
            Monitor.PulseAll(room);
        }
        Json(ns, "204 No Content", "");
    }

    // Каждый поток SSE сам отправляет последнюю версию. Медленный клиент
    // не удерживает блокировку комнаты во время записи в сокет.
    static void Subscribe(TcpClient client, NetworkStream ns, Room room, string member) {
        try {
            Send(ns, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n" +
                     "Cache-Control: no-store\r\nConnection: close\r\n\r\n");
            if (room.Meta != null && member == null) Send(ns, "event: project\ndata: " + room.Meta + "\n\n");
            int revision = -1, version = -1, pointerVersion = -1;
            var heartbeat = DateTime.UtcNow;
            for (;;) {
                if (client.Client.Poll(0, SelectMode.SelectRead)) break;
                string snapshot, pointers;
                string[] members;
                lock (room) {
                    if (revision == room.Revision && version == room.PresenceVersion &&
                        pointerVersion == room.PointerVersion && DateTime.UtcNow < heartbeat) {
                        Monitor.Wait(room, 1000);
                        continue;
                    }
                    snapshot = revision == room.Revision ? null : room.Snapshot;
                    revision = room.Revision;
                    members = version != room.PresenceVersion || DateTime.UtcNow >= heartbeat
                        ? room.Members.ToArray() : null;
                    version = room.PresenceVersion;
                    pointers = pointerVersion == room.PointerVersion ? null :
                        "[" + string.Join(",", room.Pointers.Values) + "]";
                    pointerVersion = room.PointerVersion;
                }
                if (snapshot != null) Send(ns, "event: map\ndata: " + snapshot + "\n\n");
                if (members != null) {
                    // В списке только проверенные URL-кодированные строки без кавычек.
                    string list = string.Join(",", members.Select(m => (char)34 + m + (char)34));
                    Send(ns, "event: members\ndata: [" + list + "]\n\n");
                    Send(ns, "event: presence\ndata: " + members.Length + "\n\n");
                    heartbeat = DateTime.UtcNow.AddSeconds(15);
                }
                if (pointers != null) Send(ns, "event: pointers\ndata: " + pointers + "\n\n");
            }
        } finally {
            lock (room) {
                room.Count--;
                if (member != null && room.Members.Remove(member)) room.PresenceVersion++;
                if (member != null) {
                    string id = member.Substring(0, 16);
                    if (!room.Members.Any(m => m.StartsWith(id + ":")) && room.Pointers.Remove(id))
                        room.PointerVersion++;
                }
                room.LastActive = DateTime.UtcNow;
                Monitor.PulseAll(room);
            }
        }
    }

    static bool Is(XElement e, string type) {
        return e != null && (string)e.Attribute("type") == type;
    }

    static bool Number(XElement e) {
        double n;
        return Is(e, "number") && double.TryParse(e.Value, NumberStyles.Float,
            CultureInfo.InvariantCulture, out n) && !double.IsInfinity(n) && !double.IsNaN(n);
    }

    static bool Point(XElement e) {
        return Number(e.Element("X")) && Number(e.Element("Y"));
    }

    static bool ValidMap(XElement root) {
        var ids = new HashSet<long>();

        foreach (string group in new[] { "markers", "shapes" }) {
            var list = root.Element(group);
            if (!Is(list, "array")) return false;
            foreach (var obj in list.Elements()) {
                long id;
                if (!Number(obj.Element("id")) || !long.TryParse((string)obj.Element("id"), out id) ||
                    id <= 0 || id > 9007199254740991L || !ids.Add(id) ||
                    !Is(obj.Element("label"), "string") || !Is(obj.Element("color"), "string")) return false;
                if (group == "markers") {
                    if (!Point(obj) || !Is(obj.Element("type"), "string") ||
                        ((string)obj.Element("type") == "custom" && !Is(obj.Element("symbol"), "string"))) return false;
                } else {
                    if (!Is(obj.Element("shape"), "string")) return false;
                    if ((string)obj.Element("shape") == "pencil") {
                        var pts = obj.Element("pts");
                        if (!Is(pts, "array") || pts.Elements().Count() < 2 || !pts.Elements().All(Point)) return false;
                    } else if (!new[] { "X1", "Y1", "X2", "Y2" }.All(k => Number(obj.Element(k)))) return false;
                }
            }
        }
        return true;
    }

    static bool ValidSheets(XElement sheets, int count) {
        return Is(sheets, "array") && sheets.Elements().Count() == count && sheets.Elements().All(ValidMap);
    }

    static XElement ReadJson(byte[] data) {
        var quotas = new XmlDictionaryReaderQuotas {
            MaxDepth = 16, MaxStringContentLength = 16777216, MaxArrayLength = 16777216
        };
        using (var reader = JsonReaderWriterFactory.CreateJsonReader(data, quotas))
            return XDocument.Load(reader, LoadOptions.PreserveWhitespace).Root;
    }

    static string WriteJson(XElement root) {
        using (var output = new MemoryStream()) {
            using (var writer = JsonReaderWriterFactory.CreateJsonWriter(output))
                root.WriteTo(writer);
            return Encoding.UTF8.GetString(output.ToArray());
        }
    }

    static void UpdateMap(NetworkStream ns, Room room, byte[] data) {
        int revision;
        string session, next;
        try {
            var root = ReadJson(data);
            if (!Is(root.Element("session"), "string") || !Number(root.Element("revision")) ||
                !(room.PageCount > 0 ? ValidSheets(root.Element("sheets"), room.PageCount) : ValidMap(root)))
                throw new FormatException();
            session = (string)root.Element("session");
            revision = (int)root.Element("revision");
            root.Element("revision").Value = checked(revision + 1).ToString(CultureInfo.InvariantCulture);
            var clean = new XElement("root", new XAttribute("type", "object"),
                root.Element("session"), root.Element("revision"));
            if (room.PageCount > 0) clean.Add(root.Element("sheets"));
            else clean.Add(root.Element("markers"), root.Element("shapes"));
            next = WriteJson(clean);
        } catch (Exception) {
            WriteError(ns, 400, "Bad Request"); return;
        }
        string conflict = null;
        lock (room) {
            if (session != room.Id || revision != room.Revision) conflict = room.Snapshot;
            else {
                room.Snapshot = next;
                room.Revision++;
                Monitor.PulseAll(room);
            }
        }
        if (conflict != null) Json(ns, "409 Conflict", conflict);
        else Json(ns, "200 OK", "{\"revision\":" + (revision + 1) + "}");
    }
}
