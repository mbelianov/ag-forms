// Starts the Azure Functions host (`func start`) in api/ and retries when the host fails
// during startup. Core Tools 4.x intermittently exits right after launch with
// "Value cannot be null. (Parameter 'provider')" / "Host startup operation has been canceled",
// typically when it starts while Vite and tsc are also starting. Retrying fixes it.
//
// Used by `npm run dev` (directly) and `npm run dev:hot` / `dev:swa` (via nodemon).
// A host that ran longer than STABLE_MS is considered healthy; its exit is passed through.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'api');
const MAX_ATTEMPTS = 4;
const STABLE_MS = 60_000;
const isWindows = process.platform === 'win32';

let child = null;
let stopping = false;

const killChild = () => {
  if (!child || child.exitCode !== null) return;
  if (isWindows) {
    spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
};

const shutdown = () => {
  stopping = true;
  killChild();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGUSR2', shutdown); // nodemon restart signal
process.on('exit', killChild);

const run = (attempt) => {
  const startedAt = Date.now();
  child = spawn('func', ['start', ...process.argv.slice(2)], {
    cwd: apiDir,
    stdio: 'inherit',
    shell: isWindows,
  });
  child.on('error', (err) => {
    console.error(`[func] failed to start: ${err.message}. Install with: npm install -g azure-functions-core-tools@4`);
    process.exit(1);
  });
  child.on('exit', (code) => {
    if (stopping) return;
    const lived = Date.now() - startedAt;
    if (code !== 0 && lived < STABLE_MS && attempt < MAX_ATTEMPTS) {
      console.error(`[func] host exited during startup (code ${code}); retry ${attempt}/${MAX_ATTEMPTS - 1} in 3s...`);
      setTimeout(() => run(attempt + 1), 3000);
    } else {
      process.exit(code ?? 0);
    }
  });
};

run(1);
