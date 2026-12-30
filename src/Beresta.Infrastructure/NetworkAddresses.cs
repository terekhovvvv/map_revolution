using System.Net;
using System.Net.NetworkInformation;

namespace Beresta.Infrastructure;

public static class NetworkAddresses
{
    public static IEnumerable<IPAddress> PrivateIPv4() =>
        NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up &&
                n.NetworkInterfaceType is not (NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel))
            .Select(n => n.GetIPProperties())
            .OrderByDescending(p => p.GatewayAddresses.Count > 0)
            .SelectMany(p => p.UnicastAddresses).Select(a => a.Address)
            .Where(ip => ip.GetAddressBytes() is [10, _, _, _] or [192, 168, _, _]
                or [172, >= 16 and <= 31, _, _]);
}
