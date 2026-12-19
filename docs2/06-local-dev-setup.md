# Local Development Environment Setup Guide

## Overview

The application is a React/Vite frontend (`frontend/`) and an Azure Functions v4 Node/TypeScript API (`api/`) that use Azurite as the local Azure Storage emulator (Tables for data, Blobs for PAP PDFs). The two projects are separate; a thin root `package.json` only orchestrates them for development.

The goals of the local setup are:

- one command starts everything (Azurite included);
- UI changes appear immediately (Vite HMR);
- API changes can optionally be picked up automatically.

## Prerequisites

| Tool | Version | Install |
|---|---|---|
| Node.js | 22 LTS (`.nvmrc`, `engines` in the root `package.json`, same as CI) | <https://nodejs.org> |
| Azure Functions Core Tools | 4.x | `npm install -g azure-functions-core-tools@4 --unsafe-perm true` |
| Azurite | 3.38+ (older versions reject the Blob API version used by `@azure/storage-blob`, so PAP signing fails) | `npm install -g azurite` |
| SWA CLI (only for `dev:swa`) | 2.x | `npm install -g @azure/static-web-apps-cli` |

On Windows, PowerShell must be allowed to run npm scripts:

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
```

Verify:

```bash
node --version && func --version && azurite --version
```

## First-time setup

```bash
# from the repository root
npm install                 # orchestration tools (concurrently, nodemon, wait-on)
npm --prefix api install
npm --prefix frontend install
```

Create `api/local.settings.json` (git-ignored) by copying `api/local.settings.json.example` and filling the placeholders:

| Variable | Local value |
|---|---|
| `FUNCTIONS_WORKER_RUNTIME` | `node` |
| `AzureWebJobsStorage` | `UseDevelopmentStorage=true` |
| `AZURE_STORAGE_CONNECTION_STRING` | `UseDevelopmentStorage=true` |
| `JWT_SECRET` | required, no fallback: `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"` |
| `EMAIL_CREDENTIALS_ENCRYPTION_KEY` | required for the send-by-email feature, exactly 64 hex characters: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `ALLOWED_ORIGIN` | `http://localhost:4280` (see "Origins and cookies") |
| `NODE_ENV` | `development` |

Without `EMAIL_CREDENTIALS_ENCRYPTION_KEY` the Email Settings page cannot save or test a provider (the API fails closed with a 500). Never reuse a production key locally. See `README-SWA.md` and `EMAIL-SETUP-GUIDE.md`.

**PAP test signing and PDF storage:** signed PAP PDFs are stored in the blob container `pap-pdfs`, which the application creates in the Azurite instance behind `AZURE_STORAGE_CONNECTION_STRING`. Azurite must run with the blob service enabled (the default `azurite` command and `npm run azurite` do this; `azurite-table` alone is not enough). `QES_PROVIDER` defaults to `mock`. To test signing failures set one of `QES_MOCK_OFFLINE=1`, `QES_MOCK_TIMEOUT=1`, `QES_MOCK_REJECTED=1` (or `QES_MOCK_LATENCY_MS=<ms>`) in `api/local.settings.json` and restart the Functions host. The Azurite blob emulator does not apply lifecycle policies, so PDFs are never expired locally.

`local.settings.json` must stay out of version control (already in `.gitignore`).

First run only: create the first admin user with `.\init-database.ps1` or the `register` call shown in `README-SWA.md`.

## Daily development: one command

Run these from the repository root.

| Command | What runs | Use it for |
|---|---|---|
| `npm run dev` | Azurite, API built once then `func start`, Vite (HMR) | UI work with a stable API |
| `npm run dev:hot` | Azurite, `tsc -w`, `func start` restarted by `nodemon` on every compiled change, Vite (HMR) | UI and API work |
| `npm run dev:swa` | Everything in `dev:hot` plus the SWA CLI emulator in front | Checking SWA behaviour (CSP and security headers, `staticwebapp.config.json` routes) before a PR or release |
| `npm run azurite` | Azurite only | Integration tests, `manage-data.ps1`, or running the services separately |

Stop with `Ctrl+C`; `concurrently` stops everything that the command started.

### How the modes work

```
dev / dev:hot
  Browser -> http://127.0.0.1:3000   Vite dev server (HMR)
                 |-- pages, JS, CSS  served by Vite
                 '-- /api/*          Vite proxy -> Functions host 127.0.0.1:7071

dev:swa
  Browser -> http://localhost:4280   SWA CLI emulator
                 |-- pages, JS, CSS  forwarded to Vite 127.0.0.1:3000 (HMR still works)
                 '-- /api/*          forwarded to Functions host 127.0.0.1:7071
```

- The `/api` prefix is kept end to end; `host.json` sets `routePrefix: "api"`.
- UI changes: Vite HMR, no rebuild and no browser refresh.
- API changes (`dev:hot` and `dev:swa`): `tsc -w` compiles `api/src` into `api/dist`, `nodemon` watches `api/dist` and restarts the Functions host (about 20 seconds end to end). In `dev` the API is built once at start, so restart the command after API edits.
- The host is started through `scripts/start-func.mjs`, a wrapper around `func start` that retries when the host fails during startup (see Troubleshooting).
- `npm run dev*` runs a one-off `npm --prefix api run build` first so that `api/dist` exists before the host starts.
- Do not use `npm start` in `api/`: its `prestart` hook cleans and rebuilds `dist`, which conflicts with the watcher.

### Azurite

All entry points (`npm run azurite`, `npm run dev*`, `start-azurite.ps1`, `start-azurite.sh` and the VS Code folder-open task) run the same script, `scripts/start-azurite.mjs`:

- If Azurite already listens on ports 10000, 10001 and 10002 (for example started by the folder-open task), it does not start a second copy and the command continues.
- If only some of those ports are taken by another process, it exits with an error.
- It binds to `127.0.0.1` only.
- Data location: `AZURITE_LOCATION` if set, otherwise `C:\azurite` on Windows and `~/.azurite` elsewhere. Data persists between runs.

| Service | Endpoint |
|---|---|
| Blobs | `http://127.0.0.1:10000` |
| Queues | `http://127.0.0.1:10001` |
| Tables | `http://127.0.0.1:10002` |

**Starting Azurite automatically when the workspace opens (VS Code):** `.vscode/tasks.json` defines a `Start Azurite` task with `runOn: folderOpen` that runs `npm run azurite`. VS Code runs such tasks only after automatic tasks are allowed for the workspace (*Tasks: Manage Automatic Tasks in Folder*). `.vscode/` is git-ignored, so the task is per machine; without it, `npm run dev*` starts Azurite itself.

### Origins and cookies

The browser always uses a single origin (`http://127.0.0.1:3000` for `dev` and `dev:hot`, `http://localhost:4280` for `dev:swa`) and `/api/*` goes through that origin's proxy. Requests are therefore same-origin: no CORS is involved, and the `SameSite=Strict` `session_token` cookie works in all modes. `ALLOWED_ORIGIN` only affects the `Access-Control-Allow-Origin` header of API responses and needs no change between modes. Do not open the app on `http://localhost:3000` (a different origin from the one Vite is bound to) or call the Functions host on port 7071 directly from the browser.

### Service worker / PWA

The service worker is generated only by `npm run build` and is not active under `vite dev`, so it cannot mask UI changes in the dev modes. To test offline behaviour:

```bash
cd frontend && npm run build && npx vite preview
```

Then open `http://127.0.0.1:4173`. The preview server does not proxy `/api`, so API calls fail there by design (this is what the offline banner and the network-error message are for). If the browser still shows an old UI on `localhost:4280` or `127.0.0.1:3000`, unregister the worker and clear site data in the browser's Application tab.

## Running the services separately (optional)

```bash
npm run azurite                              # terminal 1
npm --prefix api run watch                   # terminal 2 (tsc -w)
cd api && func start                         # terminal 3 (restart manually after API changes)
npm --prefix frontend run dev                # terminal 4
```

## Tests

```bash
# API unit tests (no Azurite needed)
cd api && npm test -- --testPathPattern="src/tests/utils" --forceExit

# API integration tests (Azurite must be running: npm run azurite)
cd api && npm test -- --testPathPattern="src/tests/integration" --forceExit

# Frontend
cd frontend && npm test
```

## Troubleshooting

### `func: command not found`
Install Azure Functions Core Tools globally and restart the terminal.

### `Cannot connect to storage`
Azurite is not running. `npm run dev*` starts it; otherwise run `npm run azurite`.

### `Port 7071 already in use` / `Found another Vite dev process for this project`
A previous run left a process behind (Vite is bound to port 3000 with `strictPort`, and holds a per-project lock).

```powershell
netstat -ano | findstr :7071
netstat -ano | findstr :3000
taskkill /PID <PID> /F
```

### Azurite ports partly in use
The Azurite script exits when only some of 10000-10002 are taken. Stop the other process, or stop the old Azurite and rerun.

### The Functions host exits at startup (`Value cannot be null. (Parameter 'provider')`)
Core Tools 4.12 intermittently exits right after launch with this message and `Host startup operation has been canceled`, mostly when it starts together with Vite and `tsc`. `scripts/start-func.mjs` (used by all `npm run dev*` modes) retries up to three times, so the message may appear in the log followed by a successful start. If all retries fail, run `func start` alone in `api/` to check the host.

### API returns 404 on every route
`api/host.json` must set `extensions.http.routePrefix` to `"api"`.

### Cookie not sent after login
Open the app on `http://127.0.0.1:3000` (`dev`, `dev:hot`) or `http://localhost:4280` (`dev:swa`), not on port 7071 and not on `localhost:3000`.

### Browser console: `Failed to decode downloaded font ... IBMPlexSans`
The IBM Plex font URLs requested from the Carbon styles resolve to the HTML fallback page, in `dev` and `dev:swa` alike. This does not affect function.

### PowerShell execution policy error
`Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser`

## Security considerations

- Services bind to `127.0.0.1` only (Vite, preview, Azurite, Functions via the SWA CLI/proxy); never `0.0.0.0`.
- Use `UseDevelopmentStorage=true` for Azurite and keep `local.settings.json` out of version control.
- Secrets come from `local.settings.json` or environment variables; never reuse production secrets locally.
- Local `NODE_ENV=development` omits the `Secure` cookie flag (HTTP); production sets it.

Connection strings:

```
Local (Azurite): UseDevelopmentStorage=true
Production:      DefaultEndpointsProtocol=https;AccountName=<account>;AccountKey=<key>;EndpointSuffix=core.windows.net
```

## Useful commands

```bash
# Orchestration (repository root)
npm run dev | dev:hot | dev:swa | azurite

# Azure Functions
func start --verbose           # detailed host logging
func start --port 7072         # different port (the Vite proxy and swa-cli.config.json assume 7071)

# API
npm --prefix api run build | watch | test

# Frontend
npm --prefix frontend run dev | build | lint | test
```

## Related documents

- `AGENTS.md`: project context and architecture decisions
- `docs2/01-architecture-overview.md`: system architecture
- `docs2/04-api-specification.md`: API endpoints and contracts
- `README-SWA.md`: SWA CLI details, environment variables, email key rotation
- `dev-workflow.md`: branching, CI/CD and release process
