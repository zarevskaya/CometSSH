#!/bin/sh
# Démarre en root uniquement pour donner data/ à PUID:PGID, puis lâche les droits.
set -e
PUID=${PUID:-1000}
PGID=${PGID:-1000}

case "$PUID" in ''|*[!0-9]*) echo "PUID invalide" >&2; exit 1 ;; esac
case "$PGID" in ''|*[!0-9]*) echo "PGID invalide" >&2; exit 1 ;; esac

if [ "$(id -u)" = 0 ]; then
  if [ -L /app/data ]; then echo "ERREUR : /app/data ne doit pas être un lien symbolique." >&2; exit 1; fi
  mkdir -p /app/data
  if [ "$(stat -c %u:%g /app/data)" != "$PUID:$PGID" ]; then
    chown -Rh "$PUID:$PGID" /app/data
  fi
  chmod 700 /app/data
  exec su-exec "$PUID:$PGID" "$@"
fi

# Déjà lancé sans root (ex. « user: » dans le compose) : rien à changer ici.
exec "$@"
