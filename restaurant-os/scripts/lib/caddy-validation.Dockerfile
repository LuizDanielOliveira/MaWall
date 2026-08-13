# Railpack's static provider installs Caddy with mise and copies that package
# into its runtime image. This reproduces that topology with fixed versions;
# neither a floating `latest` image nor Railpack's floating `caddy@2` selector
# is allowed in the release gate.
ARG RAILPACK_BUILDER_IMAGE=ghcr.io/railwayapp/railpack-builder:mise-2026.3.17
ARG RAILPACK_RUNTIME_IMAGE=ghcr.io/railwayapp/railpack-runtime:mise-2026.3.17

FROM ${RAILPACK_BUILDER_IMAGE} AS caddy-package
ARG CADDY_VERSION=2.11.4
RUN mise install-into "caddy@${CADDY_VERSION}" /railpack/caddy \
    && /railpack/caddy/bin/caddy version | grep -F "v${CADDY_VERSION}"

FROM ${RAILPACK_RUNTIME_IMAGE}
COPY --from=caddy-package /railpack/caddy /railpack/caddy
ENV PATH="/railpack/caddy/bin:${PATH}"
ENTRYPOINT ["/railpack/caddy/bin/caddy"]
