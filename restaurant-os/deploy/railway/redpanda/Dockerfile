FROM docker.io/library/busybox:1.37.0-uclibc@sha256:39e0df8c4d65953b55c344f017e1ff2e0031a7454b3c24e6b76d402f207e315a AS busybox

FROM docker.redpanda.com/redpandadata/redpanda:v26.1.12@sha256:3e72ea35731a893bdd3b6d283eb554416377e23766434fc85dd7941540673639

LABEL org.opencontainers.image.title="Restaurant OS Kafka broker" \
      org.opencontainers.image.description="Single-node, TLS/SASL-protected Redpanda broker for the Onda 3 pilot" \
      org.opencontainers.image.source="https://github.com/LuizDanielOliveira/MaWall"

COPY --from=busybox --chmod=0555 /bin/busybox /usr/local/bin/busybox
COPY --chown=redpanda:redpanda --chmod=0555 deploy/railway/redpanda/broker-entrypoint.sh /opt/restaurant-os/bin/broker-entrypoint

# Railway mounts persistent volumes as root. PID 1 starts only long enough to
# validate and hand ownership of the fixed data mount to uid 101; the
# entrypoint then re-execs itself with no capabilities as the redpanda user.
USER root

EXPOSE 8080 9092

STOPSIGNAL SIGTERM

ENTRYPOINT ["/opt/restaurant-os/bin/broker-entrypoint"]
