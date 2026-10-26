FROM docker.io/library/node:22.23.4-bookworm-slim@sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d AS node-runtime

FROM docker.io/library/postgres:18-bookworm@sha256:7d2695c3aa88e792e8b3b233e7e4adb296a20412c6c0ca361e3edaaacfada108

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
