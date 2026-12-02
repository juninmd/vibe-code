# End-to-end validation

Two levels. Both drive the real product: no request interception, no fixtures
inside the app.

## Local (Playwright)

```bash
bun run test:e2e
```

`playwright.config.ts` boots the real server on `:3123` with a temporary data
directory and auth off, plus Vite on `:5199`, creates a fixture git repository
and runs the specs in `e2e/`. Screenshots of the flows live in
`test-results/` and, for the workspace tour, `docs/screenshots/`.

Individual file: `bunx playwright test e2e/remote-workspace.spec.ts`.

## Cluster (`scripts/k8s-e2e.ts`)

Validates the image that would ship, on the real cluster, in an isolated
namespace (`vibe-code-e2e`) that never touches production data.

```bash
# build the branch image first (GitHub Actions)
gh workflow run image-branch.yml --ref <branch> -f tag=integration

# deploy, test and tear down
VIBE_E2E_IMAGE_TAG=integration VIBE_E2E_CDP=http://127.0.0.1:9222 bun run test:k8s
```

What it does:

1. Creates the namespace, an access-key secret, a copy of the registry pull
   secret and applies `infrastructure/k8s/e2e-sandbox.yaml`
   (`VIBE_AGENT_RUNNER=local`, 1 agent, own 2 GiB PVC).
2. Waits for the rollout and forwards `127.0.0.1:3199`.
3. Asserts the contract: `/health`, anonymous API rejected, access-key login,
   engine registry, the OpenCode doctor, `POST /api/repos` followed by a real
   clone finishing `ready`, task creation, the VAPID config, the manifest, the
   service worker push handler and gzip on hashed assets.
4. Drives the browser: login with the access key, workspace, settings →
   Modelos (doctor card) and Notificações, saving screenshots to
   `homologacao/cluster/`.
5. Deletes the namespace unless `VIBE_E2E_KEEP=1`.

Environment: `VIBE_E2E_NAMESPACE`, `VIBE_E2E_PORT`, `VIBE_E2E_REPO` (default
`https://github.com/juninmd/skills.git`), `VIBE_E2E_API_KEY`,
`VIBE_E2E_PULL_SECRET_FROM` (namespace that holds `ghcr-pull-secret`),
`VIBE_E2E_SHOTS`.

The browser comes from Playwright (`chromium.launch`) or an already running
Chromium via `VIBE_E2E_CDP`.
