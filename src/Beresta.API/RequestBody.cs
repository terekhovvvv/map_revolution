using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

namespace Beresta.API;

static class RequestBody
{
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
}
