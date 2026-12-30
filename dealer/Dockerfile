FROM node:24-bookworm-slim
ARG SOURCE_REVISION=unknown
LABEL org.opencontainers.image.title="Rongxia standalone AI dealer" \
      org.opencontainers.image.revision=$SOURCE_REVISION
WORKDIR /app
COPY dealer/package.json ./package.json
COPY dealer/dist ./dist
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production DEALER_DATABASE=/data/dealer.sqlite PORT=8010
EXPOSE 8010
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:8010/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
