// BerestaLauncher.cs — автономный лаунчер БЕРЕСТА: сам является
// веб-сервером с сетевыми сессиями (TcpListener, без http.sys → не нужны
// права администратора) и открывает приложение в браузере.
// Node.js НЕ нужен: exe полностью самодостаточен, работает на любом
// Windows со встроенным .NET Framework 4.x — ничего скачивать не надо.
//
// Аргументы: --port <n> | -p <n> | --port=<n>   (по умолчанию 7100)
//            --host <h> | --host=<h>            (по умолчанию 127.0.0.1)
//            --no-browser                        (не открывать браузер)
//
// Сборка (из корня проекта):
//   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe -nologo ^
//     -target:exe -win32icon:tools\emblem.ico -out:beresta.exe -r:System.Runtime.Serialization.dll tools\BerestaLauncher.cs tools\BerestaNetwork.cs
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

partial class BerestaLauncher {
    static string root;

    static readonly Dictionary<string, string> Mime =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
            { ".html",  "text/html; charset=utf-8" },
            { ".js",    "text/javascript; charset=utf-8" },
            { ".css",   "text/css; charset=utf-8" },
            { ".json",  "application/json; charset=utf-8" },
            { ".png",   "image/png" },
            { ".jpg",   "image/jpeg" },
            { ".svg",   "image/svg+xml" },
            { ".ico",   "image/x-icon" },
            { ".woff2", "font/woff2" }
        };

    static int Main(string[] args) {
        Console.OutputEncoding = Encoding.UTF8;
        Console.Title = "БЕРЕСТА";
        // Веб-корень — папка app рядом с exe (index.html лежит внутри неё)
        root = Path.GetFullPath(Path.Combine(
            AppDomain.CurrentDomain.BaseDirectory, "app"));

        int port = 7100;
        string host = "127.0.0.1";
        bool openBrowser = true;
        autoLan = true;
        for (int i = 0; i < args.Length; i++) {
            string a = args[i];
            if (a == "--host" || a.StartsWith("--host=")) autoLan = false;
            if (a == "--port" || a == "-p") { if (i + 1 < args.Length) int.TryParse(args[++i], out port); }
            else if (a.StartsWith("--port=")) int.TryParse(a.Substring(7), out port);
            else if (a == "--host") { if (i + 1 < args.Length) host = args[++i]; }
            else if (a.StartsWith("--host=")) host = a.Substring(7);
            else if (a == "--no-browser") openBrowser = false;
        }
        if (port <= 0 || port > 65535) port = 7100;
        serverPort = port;
        string url = "http://" + host + ":" + port + "/";

        Console.WriteLine();
        Console.WriteLine("  ======================================================");
        Console.WriteLine("   БЕРЕСТА - Учебная топографическая система");
        Console.WriteLine("  ======================================================");
        Console.WriteLine();
        Console.WriteLine("   Адрес:      " + url);
        Console.WriteLine("   Остановка:  закройте это окно или нажмите Ctrl+C");
        Console.WriteLine();

        TcpListener listener;
        try {
            listener = new TcpListener(IPAddress.Parse(host), port);
            listener.Start();
        } catch (Exception e) {
            Console.WriteLine("  [ОШИБКА] Не удалось занять порт " + port + ": " + e.Message);
            Console.WriteLine("  Возможно, БЕРЕСТА уже запущена — открываю браузер.");
            TryOpenBrowser(url);
            Console.WriteLine();
            Console.WriteLine("  Нажмите любую клавишу...");
            try { Console.ReadKey(true); } catch { }
            return 2;
        }

        // Браузер открываем с задержкой, чтобы сервер успел подняться
        if (openBrowser) {
            Thread t = new Thread(delegate () {
                Thread.Sleep(900);
                TryOpenBrowser(url);
            });
            t.IsBackground = true;
            t.Start();
        }

        AcceptClients(listener);
        return 0;
    }

    static void AcceptClients(TcpListener listener) {
        // Главный цикл: каждое соединение — в своём потоке
        // (браузер запрашивает файлы параллельно)
        for (;;) {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); }
            catch { break; }
            Thread th = new Thread(delegate () { Handle(client); });
            th.IsBackground = true;
            th.Start();
        }
    }

    static void TryOpenBrowser(string url) {
        try {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        } catch { /* браузер не открылся — не страшно, адрес на экране */ }
    }

    /// <summary>Обслужить одно соединение: файл приложения или API сессии.</summary>
    static void Handle(TcpClient client) {
        try {
            using (client) {
                client.ReceiveTimeout = 10000;
                client.SendTimeout = 60000;
                NetworkStream ns = client.GetStream();

                byte[] initial;
                string head = ReadHead(ns, out initial);
                if (head == null) return;
                string line = head.Split(new[] { "\r\n" }, StringSplitOptions.None)[0];
                string[] parts = line.Split(' ');
                if (parts.Length < 2) { Fail(client, ns, 405, "Method Not Allowed"); return; }

                string urlPath = parts[1].Split('?')[0];
                try { urlPath = Uri.UnescapeDataString(urlPath); }
                catch { Fail(client, ns, 400, "Bad Request"); return; }
                if (urlPath.StartsWith("/api/", StringComparison.Ordinal)) {
                    NetworkApi(client, ns, parts[0], urlPath, head, initial);
                    GracefulClose(client, ns);
                    return;
                }
                if (parts[0] != "GET") { Fail(client, ns, 405, "Method Not Allowed"); return; }
                if (urlPath == "/" || urlPath == "/shared") urlPath = "/index.html";

                // Защита от выхода за пределы корня (path traversal);
                // разделитель на конце — чтобы «..\app2\...» не проходил проверку
                string rel = urlPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
                string full = Path.GetFullPath(Path.Combine(root, rel));
                if (!full.StartsWith(root + Path.DirectorySeparatorChar,
                        StringComparison.OrdinalIgnoreCase)) {
                    Fail(client, ns, 403, "Forbidden"); return;
                }

                byte[] data;
                try { data = File.ReadAllBytes(full); }
                catch { Fail(client, ns, 404, "Not Found"); return; }

                string ext = Path.GetExtension(full);
                string mime;
                if (!Mime.TryGetValue(ext, out mime)) mime = "application/octet-stream";

                StringBuilder sb = new StringBuilder();
                sb.Append("HTTP/1.1 200 OK\r\n");
                sb.Append("Content-Type: ").Append(mime).Append("\r\n");
                sb.Append("Content-Length: ").Append(data.Length).Append("\r\n");
                // Код и данные — всегда свежие, картинки (карта ~15 МБ) кэшируемы
                if (ext == ".html" || ext == ".js" || ext == ".css" || ext == ".json")
                    sb.Append("Cache-Control: no-store\r\n");
                sb.Append("Connection: close\r\n\r\n");

                byte[] headBytes = Encoding.ASCII.GetBytes(sb.ToString());
                ns.Write(headBytes, 0, headBytes.Length);
                ns.Write(data, 0, data.Length);
                GracefulClose(client, ns);
            }
        } catch { /* клиент оборвал соединение — игнорируем */ }
    }

    /// <summary>
    /// Мягкое закрытие: FIN после отправки всех данных + дочитка входящих,
    /// иначе при закрытии сокета с непрочитанным буфером Windows шлёт RST
    /// и клиент может не получить конец ответа.
    /// </summary>
    static void GracefulClose(TcpClient client, NetworkStream ns) {
        try { client.Client.Shutdown(SocketShutdown.Send); } catch { }
        byte[] drain = new byte[1024];
        try { while (ns.Read(drain, 0, drain.Length) > 0) { } } catch { }
    }

    /// <summary>Прочитать заголовок запроса до пустой строки (лимит 16 КБ).</summary>
    static string ReadHead(NetworkStream ns, out byte[] initial) {
        initial = null;
        List<byte> buf = new List<byte>(2048);
        byte[] tmp = new byte[2048];
        while (buf.Count < 16384) {
            int n;
            try { n = ns.Read(tmp, 0, tmp.Length); }
            catch { return null; }
            if (n <= 0) return null;
            for (int i = 0; i < n; i++) buf.Add(tmp[i]);
            string s = Encoding.ASCII.GetString(buf.ToArray());
            int idx = s.IndexOf("\r\n\r\n", StringComparison.Ordinal);
            if (idx >= 0) {
                // В первом пакете после заголовков уже может быть часть JSON.
                initial = buf.GetRange(idx + 4, buf.Count - idx - 4).ToArray();
                return s.Substring(0, idx);
            }
        }
        return null;
    }

    /// <summary>Ответ с ошибкой + мягкое закрытие соединения.</summary>
    static void Fail(TcpClient client, NetworkStream ns, int code, string text) {
        WriteError(ns, code, text);
        GracefulClose(client, ns);
    }

    static void WriteError(NetworkStream ns, int code, string text) {
        string s = "HTTP/1.1 " + code + " " + text +
                   "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        byte[] b = Encoding.ASCII.GetBytes(s);
        try { ns.Write(b, 0, b.Length); } catch { }
    }
}
