FROM node:24-bookworm-slim AS node
FROM hyperdou-cpu:latest
USER root
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY backend/dist/game /opt/rules
COPY dealer/evaluation /opt/evaluation
USER 10001:10001
ENV PYTHONPATH=/opt/hyperdou RULES_PATH=/opt/rules
ENTRYPOINT ["python", "/opt/evaluation/evaluate.py"]
