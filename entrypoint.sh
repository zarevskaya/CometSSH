#!/bin/sh
# Démarre en root uniquement pour donner data/ à PUID:PGID, puis lâche les droits.
set -e
PUID=${PUID:-1000}
PGID=${PGID:-1000}

if [ "$(id -u)" = 0 ]; then
  mkdir -p /app/data
  if [ "$(stat -c %u:%g /app/data)" != "$PUID:$PGID" ]; then
    chown -R "$PUID:$PGID" /app/data
  fi
  chmod 700 /app/data
  exec su-exec "$PUID:$PGID" "$@"
fi

# Déjà lancé sans root (ex. « user: » dans le compose) : rien à changer ici.
exec "$@"
