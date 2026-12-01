# Deploy runbook: starling.spawnroost.com

One Compose project, `starling`, in `/srv/starling` on the shared OVH VPS (ssh alias `ovh-vps`). The shared edge Caddy
(`/srv/edge`, Cloudflare proxied, SSL Full strict) terminates TLS and proxies to the containers over the external Docker
network `edge`; Starling publishes no host ports. Images are built on your machine and sent over SSH (no registry).

```
postgres 16 (volume pgdata, project network only) -> api :8787  (alias starling-api; runs migrations, then serves)
                                                     web :8080  (alias starling-web; static build, Caddy)
                                                     cron      (daily pg_dump 02:00 UTC, optional copy to R2)
```

Steps marked **[OUTWARD]** touch DNS, the server or the network: do them deliberately. Everything else is local.

## Local checks (no network)

```
docker build -f deploy/Dockerfile --target api -t starling-api:test .
docker compose --env-file <your-test.env> -f deploy/compose.yml config -q
deploy/ship.sh --dry-run          # builds api, web, cron; ships nothing
```

## First deploy

1. **[OUTWARD] Cloudflare DNS:** add an A record `starling` -> `57.131.166.81` (the VPS IP), proxied (orange cloud),
   zone `spawnroost.com`, SSL/TLS mode Full (strict). If the proxy blocks Caddy's first ACME challenge, set the record
   DNS-only until the certificate is issued, then turn the proxy back on.
2. **[OUTWARD] Server dir and env** (ssh):
   ```
   ssh ovh-vps 'sudo mkdir -p /srv/starling && sudo chown $USER /srv/starling'
   scp deploy/env.example ovh-vps:/srv/starling/.env
   ssh ovh-vps 'nano /srv/starling/.env && chmod 600 /srv/starling/.env'
   ```
   Fill `POSTGRES_PASSWORD` (`openssl rand -hex 24`) and `BETTER_AUTH_SECRET` (`openssl rand -hex 32`, 32+ chars).
   `BETTER_AUTH_URL` and `WEB_ORIGIN` stay `https://starling.spawnroost.com`. Add the four `R2_*` values for off-site
   backups (see Backups).
3. The edge stack must be running (it creates the `edge` network); `ship.sh` checks this.
4. **[OUTWARD] Ship:** `deploy/ship.sh` (override the host with `DEPLOY_HOST`). It checks that the CSP hash in
   `starling.caddy` matches `index.html`, builds `starling-{api,web,cron}`, pipes them through
   `docker save | gzip | ssh docker load`, copies `compose.yml`, `starling.caddy` and `env.example` to `/srv/starling`,
   runs `docker compose up -d --no-build`, installs `starling.caddy` as `/srv/edge/sites/starling.caddy`, runs
   `caddy validate` on the whole edge config and reloads Caddy only if it passes (otherwise restores the previous file).
   Other projects' containers are not touched.
5. **[OUTWARD] Check:** `curl -fsS https://starling.spawnroost.com/api/health` -> `{"ok":true}`, then open the site,
   sign up, and confirm the browser console shows no CSP violations.

## Routine deploy / rollback

- **[OUTWARD] Deploy:** `deploy/ship.sh`. Tag is `<git sha>-<utc time>[-dirty]`. Migrations run when the api container
  starts, so a non-backwards-compatible migration needs a plan first.
- **[OUTWARD] Rollback:** `ssh ovh-vps cat /srv/starling/.previous-tag`, then `deploy/ship.sh --rollback <tag>`. Database
  changes are not undone. Free disk now and then: `docker image prune -a --filter until=720h`.

## Day to day (**[OUTWARD]**, on the server in `/srv/starling`; prefix `docker compose --env-file .env`)

- Status / logs: `ps`, `logs -f --tail=200 api`.
- psql: `exec postgres psql -U starling -d starling`.
- Env change: edit `.env`, then `up -d` (recreates changed services).
- If the CSP hash check fails after editing the theme script in `index.html`, ship.sh prints the new hash to paste
  into `starling.caddy`.

## Backups and restore test

`cron` writes `/backups/daily/starling-YYYY-MM-DD.dump` (pg_dump -Fc, 14 kept) in the `backups` volume at 02:00 UTC.
With `R2_*` set it also copies to `r2:starling-backups/starling/daily/`. Without R2 the dumps sit on the same disk as
the database, so set R2 before relying on them.

1. **[OUTWARD] Cloudflare:** create the R2 bucket `starling-backups` and an API token scoped to it (Object Read & Write);
   put account id, key id and secret in the server `.env`, then `docker compose --env-file .env up -d`.
2. **[OUTWARD]** Run one now: `exec cron sh /app/deploy/backup.sh`.
3. **[OUTWARD]** Restore test into a scratch database (never into `starling`):
   ```
   exec postgres psql -U starling -d starling -c 'create database scratch'
   exec cron sh -c 'RESTORE_DATABASE_URL=$(echo "$DATABASE_URL" | sed "s|/starling\$|/scratch|") \
      sh /app/deploy/restore.sh /backups/daily/starling-<date>.dump'
   exec postgres psql -U starling -d starling -c 'drop database scratch'
   ```
   To pull a dump back from R2 first, `rclone copyto` it into `/backups` using the same `RCLONE_CONFIG_R2_*` variables
   that `backup.sh` sets.
