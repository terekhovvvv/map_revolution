// На Windows запускаем exe напрямую. В других ОС можно задать путь
// к runtimeconfig.json установленного .NET для проверки той же сборки.
const { spawn } = require('node:child_process');
const path = require('node:path');
module.exports = function startLauncher(port, stdio) {
  const args = [path.resolve(__dirname, '../../beresta.exe'), '--port', String(port), '--no-browser'];
  if (!process.env.TEST_LAN) args.push('--host', '127.0.0.1');
  if (process.argv.includes('--core')) {
    args[0] = path.resolve(__dirname, '../../src/Beresta.API/bin/Release/net10.0/beresta.dll');
    return spawn('dotnet', args, { stdio });
  }
  const config = process.env.BERESTA_RUNTIME_CONFIG;
  if (config) args.unshift('dotnet', 'exec', '--runtimeconfig', config);
  return spawn(args.shift(), args, { stdio });
};
