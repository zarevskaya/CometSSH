# Node 24 : version LTS maintenue jusqu'en avril 2028.
FROM node:24-alpine
RUN apk upgrade --no-cache && apk add --no-cache su-exec
WORKDIR /app
COPY package.json package-lock.json ./
# Les modules facultatifs de ssh2 (accélération native) ne se compilent pas sous Alpine : inutile de les embarquer.
ENV NODE_ENV=production
RUN npm ci --omit=dev --omit=optional && npm cache clean --force \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /root/.npm
COPY server.js ./
COPY src ./src
COPY public ./public
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 755 /usr/local/bin/entrypoint.sh && mkdir data
# L'entrypoint démarre en root, règle les droits de data/ puis passe en PUID:PGID.
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["entrypoint.sh"]
CMD ["node","server.js"]
