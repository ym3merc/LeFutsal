# Hosting on a Google Cloud VM

A small Compute Engine VM runs this well and, unlike a free PaaS instance, it never
sleeps and never loses the team sheet. In exchange you own the box: OS updates,
certificate renewal (automated below), and the security of it.

Total setup is about 20 minutes.

## What "free" means here

Google's **Always Free** tier includes one `e2-micro` instance per month, and that is
enough for this app (it needs well under 1 GB of RAM). Two constraints matter:

- **US regions only** — `us-west1`, `us-central1` or `us-east1`. From India that means
  roughly 200–250 ms each way. Your own dragging stays instant because the marker
  moves locally, but other people see your drag about a quarter-second behind, and each
  save takes that long to confirm. Perfectly usable for picking teams; not as crisp as
  running nearby.
- **A billing account with a card is required**, even to stay inside the free tier.

If the latency bothers you, new accounts also get **$300 of credit for 90 days**, which
covers an `e2-small` in `asia-south1` (Mumbai) for those three months. After that it
bills at roughly $13–15/month, so treat it as a trial rather than a plan.

Free-tier terms change — check the current
[Google Cloud free tier page](https://cloud.google.com/free) before relying on them.
Also set a **budget alert** at $1 so a mistake can't quietly cost you money.

## 1. Create the VM

Console → **Compute Engine → VM instances → Create instance**:

| Setting | Value |
|---|---|
| Name | `weekly-lineup` |
| Region | `us-central1` (or `us-west1` / `us-east1` — must be one of these to stay free) |
| Machine type | `e2-micro` |
| Boot disk | Debian 12, 30 GB standard persistent disk (10 GB is plenty; 30 is the free limit) |
| Firewall | tick **Allow HTTP traffic** and **Allow HTTPS traffic** |

Reserve a **static external IP** (VPC network → IP addresses → reserve the one attached
to this VM). Without it the address changes on restart and your link breaks. A static IP
is free while it's attached to a running instance.

Then click **SSH** on the instance row to get a browser terminal.

## 2. Install Node and Caddy

```bash
sudo apt-get update && sudo apt-get upgrade -y
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git debian-keyring debian-archive-keyring apt-transport-https curl
```

```bash
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

## 3. Install the app

```bash
sudo useradd --system --create-home --home-dir /opt/weekly-lineup --shell /usr/sbin/nologin lineup
sudo git clone https://github.com/YOUR-USERNAME/weekly-football-lineup.git /opt/weekly-lineup
cd /opt/weekly-lineup && sudo npm install --omit=dev
sudo mkdir -p /opt/weekly-lineup/data && sudo chown -R lineup:lineup /opt/weekly-lineup
```

## 4. Set the secrets

Generate a session secret and write both values to a root-only file:

```bash
printf 'ACCESS_CODE=THURSDAY-BALL\nSESSION_SECRET=%s\nPORT=3000\nMAX_USERS=16\n' "$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')" | sudo tee /etc/weekly-lineup.env > /dev/null
sudo chmod 600 /etc/weekly-lineup.env
```

Change `THURSDAY-BALL` to whatever you want the group to type. Rotating it later signs
everyone out, which is how you kick people off if the code leaks.

## 5. Start it

```bash
sudo cp /opt/weekly-lineup/deploy/weekly-lineup.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now weekly-lineup
sudo systemctl status weekly-lineup --no-pager
```

## 6. Put HTTPS in front

Use a domain if you have one. If not, `sslip.io` resolves any IP embedded in the
hostname, so `34.123.45.67.sslip.io` points at your VM with no DNS work.

```bash
sudo cp /opt/weekly-lineup/deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile        # replace `your-hostname-here` on line 1
sudo systemctl reload caddy
```

Caddy requests a Let's Encrypt certificate on first request and renews it by itself.

Open `https://your-hostname/` and sign in with the access code. Share that URL and the
code in the group.

**HTTPS is worth the ten minutes.** Over plain HTTP the session cookie travels in the
clear, browsers flag the site as insecure, and the *Copy text* button in the share
dialog falls back to a legacy path because the clipboard API only works in a secure
context.

## Keeping it running

```bash
sudo journalctl -u weekly-lineup -f        # live logs
sudo systemctl restart weekly-lineup       # restart
```

Deploy an update:

```bash
cd /opt/weekly-lineup && sudo git pull && sudo npm install --omit=dev && sudo systemctl restart weekly-lineup
```

The team sheet lives in `/opt/weekly-lineup/data/state.json` and survives restarts and
reboots. To back it up:

```bash
sudo cp /opt/weekly-lineup/data/state.json ~/lineup-backup-$(date +%F).json
```

Enable unattended security updates so the box patches itself:

```bash
sudo apt-get install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
```

## Cost control

The VM is free only while it stays an `e2-micro` in a US region on a standard persistent
disk. A static IP is free while attached to a **running** instance and billed if you stop
the instance and keep the address. Set a budget alert (Billing → Budgets & alerts) at $1
so anything unexpected reaches you immediately.
