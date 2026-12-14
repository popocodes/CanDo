# Going live on candostar.com

The app works **offline first**: every screen, picture, sound and the AR guide are inside the APK, and the
family data is kept on the phone. The server is only used to **sync** (parent ↔ kid phones, photos,
email login, alerts). Kid progress made offline is saved on the phone and sent automatically when
the internet comes back.

The server is Node.js + SQLite, unchanged. It needs an always-on Linux server (a small VPS is enough:
1 CPU, 1 GB RAM — e.g. DigitalOcean, Hetzner, Vultr, Lightsail). Vercel does **not** work with SQLite.

## 1. Point the domain at the server

At your domain registrar, add two DNS records (use the server's public IP):

| Type | Name | Value |
|------|------|-------|
| A | `@` | `your.server.ip` |
| A | `www` | `your.server.ip` |

Open ports **80** and **443** in the server's firewall (most providers have them open by default).

## 2. Install (one command)

Copy the CanDo folder to the server (the database `cando.db` and `public/uploads` too, to keep the current family data), then:

```bash
cd CanDo
sudo bash deploy/install.sh candostar.com
```

This installs Node.js 22, the server as a background service (`cando`), free automatic HTTPS (Caddy)
and daily database backups. Running it again later **updates** the server and keeps all data.

Copying from this computer, for example:

```bash
rsync -a --exclude node_modules --exclude android --exclude www ~/Desktop/CanDo/ user@your.server.ip:CanDo/
```

## 3. Settings

Email is already set up to send from `noreply@candostar.com` (Mailgun, `smtp.mailgun.org`). `install.sh` copies the `.env`
from the CanDo folder to the server, so the email key goes along. To change the key later, edit `/opt/cando/.env`
(`SMTP_PASS`). Google/Apple sign-in and payments are set there too (see `.env.example`), then:

```bash
sudo systemctl restart cando
```

## 4. Build the app for candostar.com

On the build computer:

```bash
bash scripts/build-apk.sh https://candostar.com
```

This makes `CanDo-candostar.com.apk`.

## Everyday commands (on the server)

| What | Command |
|------|---------|
| Is it running? | `systemctl status cando` |
| Live log | `journalctl -u cando -f` |
| Restart | `sudo systemctl restart cando` |
| Update after copying new code | `sudo bash deploy/install.sh candostar.com` |
| Database | `/var/lib/cando/cando.db` |
| Backups (14 days) | `/var/lib/cando/backups/` |
| Photos | `/var/lib/cando/uploads/` |

## What needs internet

Almost nothing. Once a phone has synced once, kids **and** parents can use the app offline: missions and
steps, AR guide, giving missions, approving photos, releasing stars, perks and the star shop, wardrobe,
settings, alerts. The Parent PIN is checked on the phone when offline (after one online unlock).

Every offline change is saved on the phone and sent to the server, in order, as soon as there is
internet (checked every few seconds). A small "Offline · saved on this phone" note shows meanwhile.
Changes made on another phone show up after both phones have synced.

Needs internet (by nature, done rarely): signing up / email login, pairing a kid, adding a cadet,
changing the PIN, payments.

## Trying the real domain from this computer first (Cloudflare Tunnel)

Lets `https://candostar.com` reach the server running on this computer, with no open ports. The app built for
candostar.com keeps working unchanged when the server later moves to a hosted machine.

1. Cloudflare dashboard → add `candostar.com`, then at Namecheap change the nameservers to the two Cloudflare gives you.
   Wait until Cloudflare says the site is **Active**. Delete any old `A` record for `@` and `www`.
2. Cloudflare → **Zero Trust → Networks → Tunnels → Create a tunnel** (Cloudflared). Copy the token.
3. In that tunnel add public hostnames `candostar.com` and `www.candostar.com`, service `HTTP` → `localhost:3000`.
4. Here: `bash deploy/tunnel.sh start <token>`. Check with `bash deploy/tunnel.sh status`.

Moving to a hosted server later: run `deploy/install.sh` there, then point the Cloudflare hostnames (or DNS) at it.
After a reboot, start again with `bash deploy/tunnel.sh start`.

## Notifications on Android phones

- **Kid reminders** ("Bedroom time is coming…", 10 minutes before a planned mission) are scheduled on the phone itself.
  They work with no internet and need nothing from the server. Turned on/off by Settings > Cadet space > Gentle reminders.
- **Parent alerts** (photo sent, help, reward asked) are push messages through Firebase (free). One-time setup:
  1. https://console.firebase.google.com > **Add project** (any name, no Analytics needed).
  2. In the project: **Add app > Android**, package name `com.cando.companion`. Download `google-services.json`
     and put it in `CanDo/android/app/`. (Never commit it; it is git-ignored.)
  3. **Project settings > Service accounts > Generate new private key**. Save the file as `CanDo/firebase-service-account.json`
     and add this line to `CanDo/.env`: `FCM_SERVICE_ACCOUNT=firebase-service-account.json`
  4. Restart the server (`sudo systemctl restart cando`, or `npm start` here) and rebuild the app: `bash scripts/build-apk.sh https://candostar.com`.
  5. On the parent's phone: unlock HQ once and allow notifications. Settings > Alerts > **Notifications on this phone** turns it on/off.
- **iPhone / other phones:** use ntfy (Settings > Alerts > ntfy). It keeps working next to the Android push.

## Many families on one server

Each sign-up makes a new, empty family with its own database file (`families/<id>.db` next to `cando.db`; the list of
families and their emails is `families.db`). Families cannot see each other's data. `cando.db` is the original family.
- A phone keeps a secret family key after sign-up, log-in or pairing; every call carries it.
- Phones that were used before this update keep working on the original family ("legacy") until someone logs in.
- Back up `cando.db`, `families.db` and the `families/` folder (the install script's daily backup covers all of them).
