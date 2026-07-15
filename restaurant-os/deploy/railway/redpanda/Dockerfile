FROM docker.io/library/busybox:1.37.0-uclibc@sha256:39e0df8c4d65953b55c344f017e1ff2e0031a7454b3c24e6b76d402f207e315a AS busybox

# Redpanda publishes the same release layers to Docker Hub and its custom
# registry. The digest below is the immutable linux/amd64 manifest from the
# official Docker Hub repository, avoiding the custom registry's anonymous
# pull quota in CI and Railway builds.
FROM docker.io/redpandadata/redpanda:v26.1.12@sha256:c07c65173ceb323b2dc41fe3d8cb84a501086e5eaf3f52cbcf917255ccc255dc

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
