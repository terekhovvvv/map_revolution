using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

// Проверяем обязательные поля, сохраняя дополнительные свойства объектов,
// например стили надписей, при пересылке между клиентами разных версий.
static class MapData
{
    public const int MapLimit = 2 * 1024 * 1024;
    public const int ProjectLimit = 16 * 1024 * 1024;

    public static async Task<JsonElement> Read(HttpContext context, int limit)
    {
        if (context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } feature)
            feature.MaxRequestBodySize = limit;
        try
        {
            return await JsonSerializer.DeserializeAsync<JsonElement>(
                context.Request.Body, cancellationToken: context.RequestAborted);
        }
        catch (JsonException) { return default; }
    }

    public static JsonElement Field(this JsonElement item, string key) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(key, out var value) ? value : default;

    public static bool Array(this JsonElement item) => item.ValueKind == JsonValueKind.Array;
    public static string? Text(this JsonElement item) =>
        item.ValueKind == JsonValueKind.String ? item.GetString() : null;
    public static bool Number(this JsonElement item) =>
        item.ValueKind == JsonValueKind.Number && item.TryGetDouble(out var n) && double.IsFinite(n);

    public static bool ValidProject(JsonElement meta, JsonElement sheets)
    {
        var pages = meta.Field("pages");
        var symbols = meta.Field("symbols");
        if (!pages.Array() || !symbols.Array() || pages.GetArrayLength() == 0 ||
            !ValidSheets(sheets, pages.GetArrayLength()) ||
            System.Text.Encoding.UTF8.GetByteCount(sheets.GetRawText()) > MapLimit - 128) return false;
        var ids = new HashSet<double>();
        foreach (var page in pages.EnumerateArray())
        {
            var id = page.Field("id");
            var content = page.Field("content");
            if (!id.Number() || !ids.Add(id.GetDouble()) || !content.Field("measurements").Array() ||
                !content.Field("rulerPoints").Array()) return false;
        }
        return symbols.EnumerateArray().All(s =>
            s.Field("dataUrl").Text()?.StartsWith("data:image/", StringComparison.Ordinal) == true);
    }

    public static bool ValidSheets(JsonElement sheets, int count) =>
        sheets.Array() && sheets.GetArrayLength() == count && sheets.EnumerateArray().All(ValidPage);

    static bool Point(JsonElement p) => p.Field("X").Number() && p.Field("Y").Number();

    public static bool ValidPage(JsonElement page)
    {
        var ids = new HashSet<long>();
        foreach (var group in new[] { "markers", "shapes" })
        {
            var objects = page.Field(group);
            if (!objects.Array()) return false;
            foreach (var obj in objects.EnumerateArray())
            {
                var id = obj.Field("id");
                if (!id.Number() || !id.TryGetInt64(out var n) || n is <= 0 or > 9007199254740991 ||
                    !ids.Add(n) || obj.Field("label").Text() is null || obj.Field("color").Text() is null)
                    return false;
                if (group == "markers")
                {
                    var type = obj.Field("type").Text();
                    if (type is null || !Point(obj) || (type == "custom" && obj.Field("symbol").Text() is null))
                        return false;
                }
                else if (obj.Field("shape").Text() is not { } shape) return false;
                else if (shape == "pencil")
                {
                    var points = obj.Field("pts");
                    if (!points.Array() || points.GetArrayLength() < 2 || !points.EnumerateArray().All(Point))
                        return false;
                }
                else if (!obj.Field("X1").Number() || !obj.Field("Y1").Number() ||
                         !obj.Field("X2").Number() || !obj.Field("Y2").Number()) return false;
            }
        }
        return true;
    }
}
