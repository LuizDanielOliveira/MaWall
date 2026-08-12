FROM docker.io/library/node:22.23.1-bookworm-slim@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3 AS node-runtime

FROM docker.io/library/postgres:16-bookworm@sha256:64154d0babcb1741988719e703419af0382b19953706149f9872fbd0f438efa8

ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install --yes --no-install-recommends age awscli ca-certificates libstdc++6 tini \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 mawall-backup \
    && useradd --system --uid 10001 --gid 10001 --create-home --home-dir /home/mawall-backup --shell /usr/sbin/nologin mawall-backup \
    && install --directory --owner=mawall-backup --group=mawall-backup --mode=0700 /opt/mawall-backup /tmp/mawall-backup-runtime

COPY --from=node-runtime --chmod=0555 /usr/local/bin/node /usr/local/bin/node
COPY --chown=mawall-backup:mawall-backup --chmod=0555 services/db-backup/src /opt/mawall-backup/src

ENV NODE_ENV=production \
    HOME=/home/mawall-backup \
    TMPDIR=/tmp/mawall-backup-runtime

USER 10001:10001
WORKDIR /opt/mawall-backup

HEALTHCHECK NONE
STOPSIGNAL SIGTERM

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/node", "/opt/mawall-backup/src/cli.mjs"]
CMD ["backup"]
