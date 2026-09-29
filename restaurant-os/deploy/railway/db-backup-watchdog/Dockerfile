FROM docker.io/library/node:22.23.3-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c

ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install --yes --no-install-recommends awscli ca-certificates tini \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10002 mawall-watchdog \
    && useradd --system --uid 10002 --gid 10002 --create-home --home-dir /home/mawall-watchdog --shell /usr/sbin/nologin mawall-watchdog \
    && install --directory --owner=mawall-watchdog --group=mawall-watchdog --mode=0700 /opt/mawall-backup /tmp/mawall-watchdog-runtime

COPY --chown=mawall-watchdog:mawall-watchdog --chmod=0555 services/db-backup/src /opt/mawall-backup/src

ENV NODE_ENV=production \
    HOME=/home/mawall-watchdog \
    TMPDIR=/tmp/mawall-watchdog-runtime

USER 10002:10002
WORKDIR /opt/mawall-backup

HEALTHCHECK NONE
STOPSIGNAL SIGTERM

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/node", "/opt/mawall-backup/src/cli.mjs"]
CMD ["watchdog"]
