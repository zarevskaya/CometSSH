<p align="center"><img src="public/brand/logo.webp" width="380" alt="CometSSH"></p>

<h1 align="center">CometSSH</h1>

<p align="center">Vos serveurs SSH et leurs fichiers, depuis le navigateur.<br>
Un conteneur Docker léger, auto-hébergé, sans rien à installer sur vos serveurs.</p>

<p align="center">
  <a href="https://github.com/zarevskaya/CometSSH/releases"><img src="https://img.shields.io/badge/version-0.8.9-blue" alt="Version 0.8.9"></a>
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED" alt="Docker Compose">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522-339933" alt="Node.js >= 22">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-lightgrey" alt="Licence MIT"></a>
</p>

---

## Aperçu

<p align="center">
  <img src="screenshots/terminal.png" alt="Terminal et liste des serveurs CometSSH" width="100%">
</p>
<p align="center">
  <img src="screenshots/dashboard.png" alt="Tableau de bord et sécurité CometSSH" width="100%">
</p>

---

## Installation

Prérequis : **Docker** et **Docker Compose** (image multi-arch `linux/amd64` & `linux/arm64` publiée sur GHCR).

```bash
mkdir -p cometssh && cd cometssh
curl -fsSLO https://raw.githubusercontent.com/zarevskaya/CometSSH/main/docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/zarevskaya/CometSSH/main/.env.example
cp .env.example .env && chmod 600 .env
sed -i "s/^MASTER_KEY=$/MASTER_KEY=$(openssl rand -hex 32)/" .env
docker compose up -d
docker compose logs cometssh    # affiche le code d'installation
```

> Vous préférez construire l'image localement ? `git clone https://github.com/zarevskaya/CometSSH.git && cd CometSSH`, décommentez `build: .` dans `docker-compose.yml`, puis `docker compose up -d --build`. (Archives aussi disponibles sur [Releases](https://github.com/zarevskaya/CometSSH/releases).)

Ouvrez `http://IP-du-NAS:3077` et suivez l'assistant de première installation (compte admin, 2FA facultative, serveurs ou restauration de sauvegarde, thème).

> **Important :** gardez précieusement `MASTER_KEY` (sans elle, les identifiants enregistrés sont illisibles). Pour un usage réel, utilisez un domaine en **HTTPS** (`DOMAIN`) derrière un reverse proxy, ou un **VPN**.

---

## Fonctionnalités

- **Terminaux & connexions SSH** — Onglets par serveur, vue côte à côte, reprise de session après rechargement (F5) ou courte coupure (2 min), recherche dans l'historique (`Ctrl+Maj+F`), commandes enregistrées multi-serveurs.
- **Clé CometSSH intégrée** — Génération ed25519 dédiée (ou mot de passe / clé SSH existante), avec vérification stricte de l'empreinte de chaque serveur.
- **Explorateur SFTP & éditeur** — Navigation, tri, recherche (`Ctrl+F`) sur le dossier ou tout le serveur, compression/extraction `.zip`/`.tar.gz`, éditeur de texte avec coloration syntaxique (YAML, Nginx, JSON, shell…).
- **Tableau de bord** — Santé Linux en direct (CPU, RAM, disque, swap, uptime) et analyse des journaux de sécurité en lecture seule (force brute, balayages, `fail2ban`, mises à jour en attente).
- **Alertes** — Notifications **e-mail (SMTP)** et **Gotify (HTTPS)** : serveur injoignable, alerte de sécurité, disque ≥ 90 %, mises à jour en attente, échec de sauvegarde.
- **Sécurité renforcée** — Chiffrement AES-256-GCM lié à chaque serveur, 2FA (TOTP + codes de secours), blocage anti-bruteforce, limitation `SSH_ALLOW`, conteneur en lecture seule et sans privilèges.
- **Sauvegardes portables** — Export/import JSON chiffré par phrase de passe (manuel ou automatique dans `data/sauvegardes/`), indépendant de `MASTER_KEY`.
- **Personnalisation & mobile** — Groupes, icônes, 8 accents, 4 ambiances (dont Noir OLED), fond d'écran, transparence, interface tactile et installable en **PWA**.

*Non inclus : multi-utilisateur, tunnels, enregistrement des sessions.*

---

## Mettre à jour

Depuis le dossier de CometSSH (celui qui contient `.env` et `data/`) :

```bash
cp -a data data.avant-maj
docker compose pull
docker compose up -d
docker compose logs cometssh
```

Vos réglages (`.env`), votre compte et vos serveurs (`data/`) sont conservés. Supprimez `data.avant-maj` une fois la mise à jour validée.

---

## Variables d'environnement

Tout se règle dans `.env` (modèle : [`.env.example`](.env.example)) — et, une fois CometSSH installé, vous pouvez aussi ajuster ces réglages via **Paramètres › Sécurité › Préparer le fichier .env…** :

| Variable | Défaut | Rôle |
|---|---|---|
| `MASTER_KEY` | *(obligatoire)* | Clé hexadécimale 32 octets (`openssl rand -hex 32`) chiffrant les identifiants |
| `PUID` / `PGID` | `1000` / `1000` | Propriétaire du dossier `data/` sur l'hôte |
| `PORT` | `3077` | Port d'écoute exposé sur l'hôte |
| `BIND` | `0.0.0.0` | Adresse d'écoute (`127.0.0.1` derrière un reverse proxy local) |
| `DOMAIN` | *(vide)* | Domaine servi en HTTPS via reverse proxy (active `Secure` + `__Host-` + HSTS) |
| `TRUST_PROXY` | *(vide)* | IP du reverse proxy s'il est sur une autre machine |
| `SSH_ALLOW` | *(vide)* | Liste d'IP/CIDR/domaines autorisés en SSH (ex. `192.168.1.0/24, vps.exemple.net`) |
| `CONTAINER_NAME` | `cometssh` | Nom du conteneur (utile si plusieurs instances sur la même machine) |
| `APP_PASSWORD` | *(vide)* | Ancien mode mot de passe seul (sans compte administrateur) |

## Accès réseau

| Situation | `.env` | Accès |
|---|---|---|
| Réseau local (par défaut) | *(rien)* | `http://192.168.1.20:3077` |
| Reverse proxy HTTPS | `DOMAIN=ssh.mondomaine.fr` | `https://ssh.mondomaine.fr` |
| Accès distant | — | VPN (WireGuard, Tailscale) ou reverse proxy HTTPS |

- **Ne redirigez jamais** le port `3077` de votre box directement vers Internet.
- Côté reverse proxy, pointez vers `http://127.0.0.1:3077` (ou `http://cometssh:3000` sur un réseau Docker commun) avec les **WebSockets** activés. Proxy sur une autre machine : `TRUST_PROXY=<IP>`.

---

## Application (PWA)

Accessible en **HTTPS**, CometSSH s'installe sur l'écran d'accueil (Chrome/Edge : menu › *Installer l'application* ; iOS : Safari › *Partager* › *Sur l'écran d'accueil*). Aucune donnée serveur n'est stockée sur l'appareil.

---

<details>
<summary><strong>Dépannage rapide & astuces</strong></summary>

- **Mot de passe oublié / 2FA perdue** : arrêtez le conteneur, supprimez la clé `admin` de `data/db.json` (les serveurs sont conservés), puis redémarrez pour relancer l'assistant.
- **Débloquer un compte verrouillé** : `docker exec cometssh touch data/debloquer` (ou via *Paramètres › Sécurité › Débloquer le compte*).
- **Droits sur `data/`** : définissez `PUID` et `PGID` (valeurs de `id`) dans `.env` ; le conteneur applique les droits au démarrage.
- **Ancien nom (Bastion)** : si vous venez de Bastion, arrêtez d'abord l'ancien conteneur (`docker compose -p bastion down --remove-orphans`), puis lancez `docker compose up -d --build`. Les données et sauvegardes restent compatibles.

</details>

---

## Licence

[MIT](LICENSE) — © 2026 zarev.
