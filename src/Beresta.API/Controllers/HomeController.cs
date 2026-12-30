using Microsoft.AspNetCore.Mvc;

namespace Beresta.API.Controllers;

public sealed class HomeController : Controller
{
    // Одна HTML-страница для MVC, автономного запуска и прежних серверов.
    [HttpGet("/")]
    [HttpGet("/shared")]
    public IActionResult Index()
    {
        Response.Headers.CacheControl = "no-store";
        return File("~/index.html", "text/html; charset=utf-8");
    }
}
