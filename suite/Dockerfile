FROM node:24-bookworm-slim AS node
FROM hyperdou-cpu:latest
ARG SOURCE_REVISION=unknown
USER root
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY dealer/package.json /opt/ai-suite/dealer/package.json
COPY dealer/dist /opt/ai-suite/dealer/dist
COPY backend/dist/game /opt/ai-suite/rules
COPY suite/*.mjs /opt/ai-suite/suite/
COPY suite/demo /opt/ai-suite/demo
RUN mkdir -p /data && chown 10001:10001 /data \
    && chmod 644 /opt/ai-suite/demo/*
LABEL org.opencontainers.image.title="Rongxia unified AI CPU suite" \
      org.opencontainers.image.revision=$SOURCE_REVISION \
      org.opencontainers.image.description="HyperDou-Net weights, dealer, difficulty and unified HTTP API"
ENV SUITE_REVISION=$SOURCE_REVISION AI_DATA_DIRECTORY=/data PORT=8000
WORKDIR /opt/ai-suite
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "suite/main.mjs"]
