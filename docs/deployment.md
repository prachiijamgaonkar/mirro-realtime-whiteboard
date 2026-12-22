# Deploying Mirro on a VPS

The whole stack (Postgres, Redis, API, 2 sync servers, worker, nginx + frontend) runs from one
`docker-compose.yml`. `deploy/setup-server.sh` does the server setup in one go.

## 1. Server

- Ubuntu 22.04 or 24.04, **2 vCPU / 4 GB RAM / 20+ GB disk** (the script adds swap on smaller boxes).
- Log in with an SSH key. Open ports **22, 80, 443** in the provider's firewall.

## 2. Push the code first

The server clones from GitHub, so everything must be pushed:

```bash
git push origin development
```

## 3. Install and start (on the server)

```bash
sudo apt-get update && sudo apt-get install -y git
sudo git clone --branch development https://github.com/prachiijamgaonkar/mirro-realtime-whiteboard.git /opt/mirro
sudo bash /opt/mirro/deploy/setup-server.sh            # plain HTTP on port 80
```

For HTTPS (needed for the microphone / voice input), pass a domain that points at the server.
No domain? `nip.io` gives a free one from the IP: for `203.0.113.9` use `203-0-113-9.nip.io`:

```bash
sudo bash /opt/mirro/deploy/setup-server.sh 203-0-113-9.nip.io
```

The script: installs Docker from Ubuntu's packages, creates `deploy/prod.env` with random secrets
(mode 600), asks for a model key, Anthropic or Gemini (press Enter to skip; type it at the prompt, never paste it into
chat or commit it), builds and starts everything, then checks `/health` and the eval hook.
Re-running it keeps existing secrets.

## 4. Verify

```bash
curl -s https://YOUR-DOMAIN/health                                   # ok
curl -s -X POST https://YOUR-DOMAIN/api/eval/session                 # {"board_id": ..., tokens}
sudo docker compose --env-file /opt/mirro/deploy/prod.env ps         # all services running
```

Then open the site in two different browsers, create an account in each, share a board, and edit at
the same time.

## 5. Update after changes

```bash
sudo bash /opt/mirro/deploy/update.sh
```

## 6. Useful commands

```bash
cd /opt/mirro
sudo docker compose --env-file deploy/prod.env logs -f sync1 sync2 worker api   # live logs
sudo docker compose --env-file deploy/prod.env restart worker                   # after changing the API key in deploy/prod.env
sudo docker compose --env-file deploy/prod.env exec postgres pg_dump -U mirro mirro > backup.sql
```

## Notes

- `ENABLE_EVAL=1` in `deploy/prod.env` turns on `/api/eval/*` for the evaluators; remove it afterwards.
- Secrets live only in `deploy/prod.env` (gitignored). Rotate `JWT_SECRET` to invalidate all sessions.
- Postgres and Redis are not exposed publicly; only nginx (or Caddy) listens on the host.
