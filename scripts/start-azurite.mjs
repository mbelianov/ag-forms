// Single entry point for starting Azurite (Azure Storage emulator) locally.
// Used by: `npm run azurite`, `npm run dev*`, the VS Code folder-open task,
// start-azurite.ps1 and start-azurite.sh.
//
// - If Azurite is already listening on its ports (e.g. started by the folder-open task),
//   it does not start a second copy; it stays alive so `concurrently` keeps running.
// - Data location: AZURITE_LOCATION, else C:\azurite on Windows, else ~/.azurite.
// - Only binds to 127.0.0.1.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const HOST = '127.0.0.1';
const SERVICES = [
  { name: 'Blobs', port: 10000 },
  { name: 'Queues', port: 10001 },
  { name: 'Tables', port: 10002 },
];

const isWindows = process.platform === 'win32';
const location =
  process.env.AZURITE_LOCATION || (isWindows ? 'C:\\azurite' : path.join(os.homedir(), '.azurite'));

const isListening = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ host: HOST, port });
    socket.setTimeout(1000);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });

const states = await Promise.all(SERVICES.map((s) => isListening(s.port)));
const running = SERVICES.filter((_, i) => states[i]);

if (running.length === SERVICES.length) {
  console.log(`[azurite] already running on ${HOST} (ports 10000-10002); not starting another instance.`);
  const keepAlive = setInterval(() => {}, 1 << 30);
  const stop = () => { clearInterval(keepAlive); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} else if (running.length > 0) {
  console.error(
    `[azurite] ports already in use by something else: ${running.map((s) => `${s.name} ${s.port}`).join(', ')}. ` +
      'Stop it or free the ports, then retry.'
  );
  process.exit(1);
} else {
  mkdirSync(location, { recursive: true });
  console.log(`[azurite] starting, data in ${location}`);
  SERVICES.forEach((s) => console.log(`[azurite]   ${s.name}: http://${HOST}:${s.port}`));

  const child = spawn(
    'azurite',
    [
      '--silent',
      '--blobHost', HOST,
      '--queueHost', HOST,
      '--tableHost', HOST,
      '--location', location,
      '--debug', path.join(location, 'debug.log'),
    ],
    { stdio: 'inherit', shell: isWindows }
  );
  child.on('error', (err) => {
    console.error(`[azurite] failed to start: ${err.message}. Install with: npm install -g azurite`);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  const stop = () => child.kill();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
