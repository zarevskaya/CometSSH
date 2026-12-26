<p align="center"><img src="public/brand/logo.webp" width="380" alt="CometSSH"></p>

<h1 align="center">CometSSH</h1>

<p align="center">Vos serveurs SSH et leurs fichiers, depuis le navigateur.<br>
Un conteneur Docker léger, auto-hébergé, sans rien à installer sur vos serveurs.</p>

<p align="center">
  <a href="https://github.com/zarevskaya/CometSSH/releases"><img src="https://img.shields.io/badge/version-0.10.2-blue" alt="Version 0.10.2"></a>
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED" alt="Docker Compose">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A522-339933" alt="Node.js >= 22">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-lightgrey" alt="Licence MIT"></a>
</p>

Conçue pour un usage personnel ou homelab (**un seul compte administrateur**), **CometSSH** vous permet de piloter vos serveurs Linux et leurs fichiers depuis un ordinateur ou un smartphone, sans ouvrir de ports supplémentaires sur vos machines distantes.

---

## Aperçu

<p align="center">
  <img src="screenshots/terminal.png" alt="Terminal et liste des serveurs CometSSH" width="100%">
</p>
<p align="center">
  <img src="screenshots/dashboard.png" alt="Tableau de bord et sécurité CometSSH" width="100%">
</p>

---

## Fonctionnalités

- **Terminaux & connexions SSH** — Un onglet par serveur, vue côte à côte pour comparer deux machines, reprise automatique de votre session après un rechargement de page ou une courte coupure réseau (2 min), recherche dans l'historique (`Ctrl+Maj+F`) et commandes rapides enregistrées multi-serveurs.
- **Bureau distant RDP (optionnel, IronRDP)** — Désactivé par défaut (aucune image téléchargée, 0 ressource consommée). Une fois activé, ouvre vos bureaux Windows directement dans un onglet CometSSH en **un clic**, en **WebAssembly** (sans iframe ni logo tiers), avec clavier AZERTY, redimensionnement dynamique en plein écran et persistance après `F5`.
- **Clé SSH dédiée en un clic** — CometSSH génère sa propre clé de connexion (ou utilise votre mot de passe / clé existante), sans configuration manuelle compliquée.
- **Explorateur de fichiers (SFTP) & éditeur** — Parcourez vos dossiers, triez et recherchez (`Ctrl+F`) dans un répertoire ou sur tout le serveur, compressez/extrayez des archives `.zip` et `.tar.gz`, et modifiez vos fichiers de configuration avec coloration syntaxique (YAML, Nginx, JSON, shell…).
- **Tableau de bord & surveillance** — Suivi en direct de la santé de vos serveurs Linux (CPU, RAM, disque, swap, temps d'activité) et analyse des journaux de sécurité en lecture seule (tentatives d'intrusion, balayages, état `fail2ban`, mises à jour système en attente).
- **Alertes** — Notifications **e-mail (SMTP)**, **Gotify**, **ntfy** ou **Discord** dès qu'un serveur devient injoignable, qu'une alerte de sécurité apparaît, qu'un disque dépasse 90 %, qu'une mise à jour attend ou qu'une sauvegarde échoue.
- **Sauvegardes portables** — Export et import en un clic d'une sauvegarde chiffrée par mot de passe (manuelle ou automatique dans `data/sauvegardes/`), pour restaurer facilement vos serveurs sur une nouvelle machine.
- **Personnalisation & mobile** — Groupes, icônes, coloration configurable de l'onglet serveur actif (*Neutre* / *Discret* / *Marqué*), 8 couleurs d'accent, 4 ambiances (dont Noir OLED), fond d'écran, transparence, et interface tactile installable comme application sur smartphone (**PWA**).

*Non inclus : multi-utilisateur, tunnels réseau, enregistrement vidéo des sessions.*

---

## Sécurité intégrée

Parce que CometSSH centralise l'accès à vos serveurs, chaque couche est pensée pour protéger vos identifiants et limiter les risques, sans réglage complexe :

- **Coffre-fort chiffré** — Vos mots de passe et clés SSH sont chiffrés sur disque grâce à votre clé maître (`MASTER_KEY`). Même si quelqu'un copie le dossier `data/`, vos identifiants restent illisibles.
- **Protection du compte** — Au premier lancement, un code d'installation unique s'affiche dans les journaux Docker pour éviter qu'un inconnu ne s'approprie l'instance. Vous pouvez activer la **double authentification (2FA)** (application d'authentification + codes de secours), et les tentatives de connexion répétées sont automatiquement bloquées.
- **Vérification des serveurs** — CometSSH mémorise l'empreinte de chaque serveur lors de la première connexion et vous avertit si elle change (protection contre l'usurpation). Avec `SSH_ALLOW`, vous pouvez aussi restreindre les machines joignables à votre réseau local ou à une liste précise.
- **Conteneur cloisonné** — L'application fonctionne dans un conteneur en lecture seule (seul le dossier `data/` est modifiable) et sans privilèges système : même en cas de faille, le conteneur ne peut pas modifier le système hôte.
- **Accès HTTPS strict** — Dès que vous renseignez `DOMAIN`, CometSSH impose le chiffrement HTTPS, protège les cookies de session contre le vol et refuse les accès provenant d'un autre nom de domaine.

---

## Installation

Prérequis : **Docker** et **Docker Compose** (image multi-architecture `linux/amd64` & `linux/arm64` publiée sur GHCR).

1. Créez un dossier, téléchargez la configuration et générez votre clé de chiffrement :
   ```bash
   mkdir -p cometssh && cd cometssh
   curl -fsSLO https://raw.githubusercontent.com/zarevskaya/CometSSH/main/docker-compose.yml
   curl -fsSLO https://raw.githubusercontent.com/zarevskaya/CometSSH/main/.env.example
   cp .env.example .env && chmod 600 .env
   sed -i "s/^MASTER_KEY=$/MASTER_KEY=$(openssl rand -hex 32)/" .env
   ```
2. Téléchargez l'image et démarrez CometSSH :
   ```bash
   docker compose pull && docker compose up -d
   docker compose logs cometssh    # affiche le code d'installation
   ```

> Vous préférez construire l'image localement ? `git clone https://github.com/zarevskaya/CometSSH.git && cd CometSSH`, décommentez `build: .` dans `docker-compose.yml`, puis `docker compose up -d --build`. (Des archives sont aussi disponibles dans [Releases](https://github.com/zarevskaya/CometSSH/releases).)

3. Ouvrez `http://IP-du-serveur:3077` dans votre navigateur et suivez l'assistant de première installation (code d'installation, compte administrateur, 2FA facultative, serveurs ou restauration de sauvegarde, thème).

> **Important :** conservez précieusement votre `MASTER_KEY` (sans elle, les identifiants enregistrés sont illisibles). Pour un usage réel, utilisez un domaine en **HTTPS** (`DOMAIN`) derrière un reverse proxy, ou passez par un **VPN**.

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

Tout se règle dans `.env` (modèle : [`.env.example`](.env.example)). Une fois CometSSH installé, un assistant intégré dans **Paramètres › Sécurité › Préparer le fichier .env…** vous aide aussi à générer ces réglages proprement :

| Variable | Défaut | Rôle |
|---|---|---|
| `MASTER_KEY` | *(obligatoire)* | Clé secrète (32 caractères minimum, générée via `openssl rand -hex 32`) qui chiffre vos identifiants |
| `PUID` / `PGID` | `1000` / `1000` | Identifiants utilisateur/groupe propriétaires du dossier `data/` sur l'hôte |
| `PORT` | `3077` | Port d'écoute exposé sur l'hôte |
| `BIND` | `0.0.0.0` | Adresse d'écoute (`127.0.0.1` pour n'autoriser l'accès que via un reverse proxy local) |
| `DOMAIN` | *(vide)* | Domaine servi en HTTPS via reverse proxy (active la protection HTTPS complète de la session) |
| `TRUST_PROXY` | *(vide)* | IP ou plage du reverse proxy s'il est sur une autre machine (pour identifier correctement les visiteurs) |
| `SSH_ALLOW` | *(vide)* | Liste d'IP, plages ou domaines autorisés en SSH (ex. `192.168.1.0/24, vps.exemple.net`) |
| `CONTAINER_NAME` | `cometssh` | Nom du conteneur (utile si vous lancez plusieurs instances sur la même machine) |
| `RDP_GATEWAY_URL` | *(vide)* | URL interne de la passerelle IronRDP optionnelle (ex. `http://rdp-gateway:7171`). Vide = RDP désactivé |
| `RDP_GATEWAY_USER` | *(vide)* | Utilisateur interne partagé entre CometSSH et le conteneur `rdp-gateway` (ex. `cometssh`) |
| `RDP_GATEWAY_PASS` | *(vide)* | Mot de passe interne aléatoire partagé entre CometSSH et `rdp-gateway` |
| `APP_PASSWORD` | *(vide)* | Ancien mode par mot de passe unique (sans compte administrateur) |

## Bureau distant RDP (optionnel)

Par défaut, le service `rdp-gateway` (`devolutions/devolutions-gateway:2027.1.0`) est placé sous le profil Docker `rdp` : **un `docker compose up -d` standard ne le télécharge pas et ne le lance pas**.

Pour l'activer :
1. Ajoutez dans votre `.env` :
   ```bash
   RDP_GATEWAY_URL=http://rdp-gateway:7171
   RDP_GATEWAY_USER=cometssh
   RDP_GATEWAY_PASS=<mot-de-passe-aleatoire-long>
   ```
2. Démarrez avec le profil `rdp` :
   ```bash
   docker compose --profile rdp up -d
   ```
3. Dans CometSSH, cliquez sur **`+` › Bureau RDP** pour créer une fiche dédiée.

**Sécurité :** aucun port de `rdp-gateway` (`7171` / `8181`) n'est exposé sur l'hôte. Seul l'upgrade WebSocket `/jet/rdp` est relayé par CometSSH après vérification de la session, de l'origine (`sameOrigin`) et des règles `SSH_ALLOW` / adresses interdites (`resolveTarget`). Note : le protocole CredSSP étant négocié directement en WebAssembly par le navigateur, le mot de passe RDP de la fiche est transmis au client authentifié lors de l'ouverture de la session (avec `Cache-Control: no-store`).

## Accès réseau

| Situation | `.env` | Accès |
|---|---|---|
| Réseau local (par défaut) | *(rien)* | `http://192.168.1.20:3077` |
| Reverse proxy HTTPS | `DOMAIN=ssh.mondomaine.fr` | `https://ssh.mondomaine.fr` |
| Accès distant | — | VPN (WireGuard, Tailscale) ou reverse proxy HTTPS |

- **Ne redirigez jamais** le port `3077` de votre box directement vers Internet.
- Côté reverse proxy, pointez vers `http://127.0.0.1:3077` (ou `http://cometssh:3000` sur un réseau Docker commun) en activant les **WebSockets**. Si le proxy est sur une autre machine, ajoutez `TRUST_PROXY=<IP>`.

---

## Application (PWA)

En **HTTPS**, CometSSH peut s'installer comme une application sur votre ordinateur ou smartphone (Chrome/Edge : menu › *Installer l'application* ; iOS : Safari › *Partager* › *Sur l'écran d'accueil*). Aucune donnée serveur n'est stockée sur l'appareil.

---

<details>
<summary><strong>Dépannage rapide & astuces</strong></summary>

- **Mot de passe oublié / 2FA perdue** : arrêtez le conteneur, supprimez la clé `admin` de `data/db.json` (vos serveurs sont conservés), puis redémarrez pour relancer l'assistant.
- **Débloquer un compte verrouillé** : `docker exec cometssh touch data/debloquer` (ou via *Paramètres › Sécurité › Débloquer le compte*).
- **Droits sur `data/`** : définissez `PUID` et `PGID` (valeurs retournées par la commande `id`) dans `.env` ; le conteneur applique les droits au démarrage.
- **Ancien nom (Bastion)** : si vous venez de Bastion, arrêtez d'abord l'ancien conteneur (`docker compose -p bastion down --remove-orphans`), puis lancez `docker compose up -d --build`. Vos données et sauvegardes restent compatibles.

</details>

---

## Licence

[MIT](LICENSE) — © 2026 zarev.

*La fonctionnalité RDP optionnelle s'appuie sur [`@devolutions/iron-remote-desktop-rdp`](https://github.com/Devolutions/IronRDP) et [`devolutions-gateway`](https://github.com/Devolutions/devolutions-gateway) (double licence `MIT OR Apache-2.0`).*
