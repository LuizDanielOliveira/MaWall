FROM docker.io/library/node:22.23.4-bookworm-slim@sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d

RUN command -v setpriv >/dev/null \
    && groupadd --system --gid 10003 mawall-synthetic \
    && useradd --system --uid 10003 --gid 10003 --create-home --home-dir /home/mawall-synthetic --shell /usr/sbin/nologin mawall-synthetic \
    && install --directory --owner=mawall-synthetic --group=mawall-synthetic --mode=0700 /opt/mawall-synthetic /var/lib/mawall-synthetic

COPY --chown=mawall-synthetic:mawall-synthetic --chmod=0555 services/synthetic-monitor/src /opt/mawall-synthetic/src
COPY --chmod=0555 deploy/railway/synthetic-monitor/entrypoint.sh /usr/local/bin/mawall-synthetic-entrypoint

ENV NODE_ENV=production \
    HOME=/home/mawall-synthetic \
    SYNTHETIC_STATE_FILE=/var/lib/mawall-synthetic/pending.json

WORKDIR /opt/mawall-synthetic

HEALTHCHECK NONE
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/mawall-synthetic-entrypoint"]
CMD ["/usr/local/bin/node", "/opt/mawall-synthetic/src/cli.mjs"]
