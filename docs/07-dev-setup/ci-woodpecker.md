# CI on Woodpecker

BalloCRM's CI and deploys move from GitHub Actions to a self-hosted
[Woodpecker CI](https://woodpecker-ci.org) server, so the project uses no GitHub Actions
minutes. The pipelines are in `.woodpecker/`:

- `ci.yaml`: lint, typecheck, unit tests with the coverage floor, integration tests, build,
  then Playwright e2e. Runs on every pull request and on pushes to dev, stage and main.
- `deploy.yaml`: after `ci` passes on a push to dev or stage, builds the app and migrate images,
  pushes them to GHCR and deploys over SSH with the `crm-ci` key, then checks
  `/api/v1/health` reports the new SHA. Prod never deploys automatically: run the pipeline by
  hand in the Woodpecker UI with the variable `DEPLOY_ENV=prod`.

Results show on pull requests as a normal commit status (`ci/woodpecker/...`).

## The CI VM

Woodpecker runs on its own VM, not the shared dev/stage host: a Playwright run would starve the
apps there, and the agent needs Docker access, which must not sit next to other projects.

- Size: 4 vCPU, 8 GB RAM, 80 GB disk, Ubuntu 24.04 with Docker.
- Reachable over HTTPS on a hostname (for example `ci.balloinnovations.com`), proxied to port 8000.

## Setting it up (once)

1. **GitHub OAuth app** (org settings, Developer settings, OAuth apps): homepage
   `https://<ci host>`, callback `https://<ci host>/authorize`. Note the client ID and secret.
2. **On the VM:** copy `deploy/ci/compose.yml` and `deploy/ci/.env.example` to `/opt/woodpecker`,
   fill in `.env` (agent secret: `openssl rand -hex 32`), then `docker compose up -d`.
3. **Sign in** at `https://<ci host>` with GitHub and enable the `ballo-crm` repository.
   Repository settings:
   - **Trusted:** on (the image steps need privileged Docker builds).
   - **Approval for forks:** "Approvals required for forked repositories". The repo is public:
     never let a fork's pull request run without a maintainer looking at it first.
4. **Secrets** (repository settings, Secrets), available to the `deploy` pipeline only:
   - `ghcr_user`, `ghcr_token`: a GitHub token with `write:packages` for the org's GHCR.
   - `deploy_host`, `deploy_user` (`crm-ci`), `deploy_ssh_key`, `deploy_known_hosts`: the same
     values as the GitHub environment secrets today.
5. **Branch protection** on dev, stage and main: require `ci/woodpecker/pr/ci` instead of the
   GitHub Actions checks.
6. **Run both** until Woodpecker has been green on a few pull requests and one dev deploy, then
   delete `.github/workflows/ci.yml` and `deploy.yml`.

## Day to day

- Re-run a failed pipeline from the Woodpecker UI (the "Restart" button).
- Roll back: run `deploy` by hand on an older commit, or `ssh ... <env> rollback` (runbook,
  `environments-and-deployment.md`).
- Playwright reports: the e2e step's log. When `@playwright/test` changes version, update the
  image tag in `.woodpecker/ci.yaml` to match.
