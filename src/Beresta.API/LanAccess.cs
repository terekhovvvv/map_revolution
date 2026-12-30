using System.Net;

namespace Beresta.API;

public sealed class LanAccess(Func<Task<string?>>? start)
{
    public async Task<string?> GetInvitationAddressAsync(IPAddress? localAddress)
    {
        if (start == null || localAddress == null || !IPAddress.IsLoopback(localAddress))
            return null;
        return await start();
    }
}
