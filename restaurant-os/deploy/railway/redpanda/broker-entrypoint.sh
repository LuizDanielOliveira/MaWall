#!/usr/bin/env bash
set -Eeuo pipefail

umask 077

readonly SOURCE_TOPICS=(
  "orders.v1"
  "billing.v1"
  "table-sessions.v1"
  "production.v1"
  "cash.v1"
  "inventory.v1"
  "platform.v1"
  "realtime.v1"
)
readonly DLQ_TOPIC="restaurant.consumer.dlq.v1"
readonly BROKER_PORT=9092
readonly BOOTSTRAP_BROKER_PORT=19092
readonly RPC_PORT=33145
readonly ADMIN_PORT=9644
readonly DATA_DIRECTORY="/var/lib/redpanda/data"
readonly SOURCE_RETENTION_MS=604800000
# retention.bytes is enforced per partition. The current Railway plan caps the
# volume at 5 GB, so eight source topics use at most ~1.5 GiB combined and the
# DLQ ~384 MiB, leaving ample headroom for internal topics and compaction.
readonly SOURCE_RETENTION_BYTES_PER_PARTITION=67108864
readonly DLQ_RETENTION_MS=2592000000
readonly DLQ_RETENTION_BYTES_PER_PARTITION=134217728
readonly TOPIC_SEGMENT_MS=86400000

broker_pid=""
http_pid=""
monitor_pid=""
health_file=""
runtime_directory=""

fail() {
  printf 'BROKER_BOOTSTRAP_FAILED:%s\n' "$1" >&2
  cleanup 1
}

require_variable() {
  local name="$1"
  [[ -n "${!name:-}" ]] || fail "${name}_REQUIRED"
}

validate_integer() {
  local name="$1"
  local minimum="$2"
  local maximum="$3"
  local value="${!name:-}"
  [[ "$value" =~ ^[0-9]+$ ]] || fail "${name}_INVALID"
  (( value >= minimum && value <= maximum )) || fail "${name}_INVALID"
}

cleanup() {
  local exit_code="${1:-0}"
  trap - TERM INT EXIT
  [[ -z "$health_file" ]] || rm -f "$health_file" "${health_file}.tmp"

  for pid in "$monitor_pid" "$http_pid" "$broker_pid"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done
  for pid in "$monitor_pid" "$http_pid" "$broker_pid"; do
    if [[ -n "$pid" ]]; then
      wait "$pid" 2>/dev/null || true
    fi
  done
  if [[ -n "$runtime_directory" && \
    "$runtime_directory" == /tmp/restaurant-os-redpanda.* ]]; then
    rm -rf -- "$runtime_directory"
  fi
  exit "$exit_code"
}

trap 'cleanup 143' TERM INT
trap 'cleanup $?' EXIT

require_variable RAILWAY_VOLUME_MOUNT_PATH
[[ "$RAILWAY_VOLUME_MOUNT_PATH" == "$DATA_DIRECTORY" ]] || \
  fail "RAILWAY_VOLUME_MOUNT_PATH_INVALID"

# Railway volumes are root-owned at mount time. Restrict the privileged phase
# to this exact path, then permanently drop uid/gid and every capability.
if [[ "$(id -u)" == "0" ]]; then
  mkdir -p -- "$DATA_DIRECTORY"
  chown redpanda:redpanda "$DATA_DIRECTORY"
  chmod 0700 "$DATA_DIRECTORY"
  export HOME=/var/lib/redpanda USER=redpanda LOGNAME=redpanda
  exec /usr/bin/setpriv \
    --reuid=redpanda \
    --regid=redpanda \
    --init-groups \
    --bounding-set=-all \
    --no-new-privs \
    /opt/restaurant-os/bin/broker-entrypoint
fi

[[ "$(id -u)" == "101" && "$(id -g)" == "101" ]] || \
  fail "REDPANDA_RUNTIME_IDENTITY_INVALID"

for name in \
  REDPANDA_ADVERTISED_HOST \
  REDPANDA_TLS_CA_B64 \
  REDPANDA_TLS_CERT_B64 \
  REDPANDA_TLS_KEY_B64 \
  RP_BOOTSTRAP_USER \
  REDPANDA_APP_USERNAME \
  REDPANDA_APP_PASSWORD; do
  require_variable "$name"
done

advertised_host="${REDPANDA_ADVERTISED_HOST,,}"
if [[ "${NODE_ENV:-production}" == "test" ]]; then
  [[ "$advertised_host" =~ ^[a-z0-9][a-z0-9.-]{0,252}$ ]] || \
    fail "REDPANDA_ADVERTISED_HOST_INVALID"
else
  [[ "$advertised_host" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.railway\.internal$ ]] || \
    fail "REDPANDA_ADVERTISED_HOST_NOT_PRIVATE_RAILWAY_DNS"
fi

app_username="$REDPANDA_APP_USERNAME"
[[ "$app_username" =~ ^[a-zA-Z0-9._-]{3,64}$ ]] || \
  fail "REDPANDA_APP_USERNAME_INVALID"
(( ${#REDPANDA_APP_PASSWORD} >= 32 && ${#REDPANDA_APP_PASSWORD} <= 256 )) || \
  fail "REDPANDA_APP_PASSWORD_INVALID"
[[ "$REDPANDA_APP_PASSWORD" != *:* && \
  ! "$REDPANDA_APP_PASSWORD" =~ [[:space:][:cntrl:]] ]] || \
  fail "REDPANDA_APP_PASSWORD_INVALID"
app_password="$REDPANDA_APP_PASSWORD"

IFS=':' read -r bootstrap_username bootstrap_password bootstrap_mechanism bootstrap_extra <<<"$RP_BOOTSTRAP_USER"
[[ -n "$bootstrap_username" && "$bootstrap_username" =~ ^[a-zA-Z0-9._-]{3,64}$ ]] || \
  fail "RP_BOOTSTRAP_USER_INVALID"
(( ${#bootstrap_password} >= 32 && ${#bootstrap_password} <= 256 )) || \
  fail "RP_BOOTSTRAP_USER_INVALID"
[[ ! "$bootstrap_password" =~ [[:space:][:cntrl:]] ]] || \
  fail "RP_BOOTSTRAP_USER_INVALID"
[[ "${bootstrap_mechanism^^}" == "SCRAM-SHA-512" && -z "$bootstrap_extra" ]] || \
  fail "RP_BOOTSTRAP_USER_MECHANISM_INVALID"
[[ "$app_username" != "$bootstrap_username" ]] || \
  fail "REDPANDA_APP_USER_MUST_NOT_BE_SUPERUSER"
bootstrap_credential="$RP_BOOTSTRAP_USER"
unset REDPANDA_APP_PASSWORD RP_BOOTSTRAP_USER

export PORT="${PORT:-8080}"
export REDPANDA_SMP="${REDPANDA_SMP:-1}"
export REDPANDA_MEMORY_MB="${REDPANDA_MEMORY_MB:-1536}"
export REDPANDA_RESERVE_MEMORY_MB="${REDPANDA_RESERVE_MEMORY_MB:-256}"
validate_integer PORT 1024 65535
validate_integer REDPANDA_SMP 1 8
validate_integer REDPANDA_MEMORY_MB 1024 32768
validate_integer REDPANDA_RESERVE_MEMORY_MB 128 8192
(( REDPANDA_RESERVE_MEMORY_MB < REDPANDA_MEMORY_MB )) || \
  fail "REDPANDA_MEMORY_BUDGET_INVALID"
for reserved_port in \
  "$BROKER_PORT" \
  "$BOOTSTRAP_BROKER_PORT" \
  "$RPC_PORT" \
  "$ADMIN_PORT"; do
  [[ "$PORT" != "$reserved_port" ]] || fail "PORT_CONFLICT"
done

data_directory="$RAILWAY_VOLUME_MOUNT_PATH"
[[ -w "$data_directory" ]] || fail "RAILWAY_VOLUME_NOT_WRITABLE"

runtime_directory="$(mktemp -d /tmp/restaurant-os-redpanda.XXXXXX)"
tls_directory="$runtime_directory/tls"
health_directory="$runtime_directory/http"
mkdir -p "$tls_directory" "$health_directory/health"
health_file="$health_directory/health/ready"

ca_file="$tls_directory/ca.pem"
cert_file="$tls_directory/server.pem"
key_file="$tls_directory/server-key.pem"
printf '%s' "$REDPANDA_TLS_CA_B64" | base64 --decode >"$ca_file" || \
  fail "REDPANDA_TLS_CA_B64_INVALID"
printf '%s' "$REDPANDA_TLS_CERT_B64" | base64 --decode >"$cert_file" || \
  fail "REDPANDA_TLS_CERT_B64_INVALID"
printf '%s' "$REDPANDA_TLS_KEY_B64" | base64 --decode >"$key_file" || \
  fail "REDPANDA_TLS_KEY_B64_INVALID"
chmod 0400 "$ca_file" "$cert_file" "$key_file"

openssl x509 -in "$ca_file" -noout -checkend 86400 >/dev/null 2>&1 || \
  fail "REDPANDA_TLS_CA_INVALID_OR_EXPIRING"
openssl x509 -in "$cert_file" -noout -checkend 86400 >/dev/null 2>&1 || \
  fail "REDPANDA_TLS_CERT_INVALID_OR_EXPIRING"
openssl pkey -in "$key_file" -noout -check >/dev/null 2>&1 || \
  fail "REDPANDA_TLS_KEY_INVALID"
openssl verify -purpose sslserver -CAfile "$ca_file" "$cert_file" \
  >/dev/null 2>&1 || \
  fail "REDPANDA_TLS_CHAIN_INVALID"
openssl x509 -in "$cert_file" -noout -checkhost "$advertised_host" >/dev/null 2>&1 || \
  fail "REDPANDA_TLS_HOSTNAME_MISMATCH"
openssl x509 -in "$cert_file" -noout -checkip 127.0.0.1 >/dev/null 2>&1 || \
  fail "REDPANDA_TLS_LOOPBACK_IP_MISMATCH"

certificate_public_key="$runtime_directory/certificate-public-key.der"
private_public_key="$runtime_directory/private-public-key.der"
openssl x509 -in "$cert_file" -pubkey -noout | \
  openssl pkey -pubin -outform DER >"$certificate_public_key" 2>/dev/null || \
  fail "REDPANDA_TLS_CERT_PUBLIC_KEY_INVALID"
openssl pkey -in "$key_file" -pubout -outform DER >"$private_public_key" 2>/dev/null || \
  fail "REDPANDA_TLS_PRIVATE_KEY_INVALID"
cmp -s "$certificate_public_key" "$private_public_key" || \
  fail "REDPANDA_TLS_KEYPAIR_MISMATCH"
rm -f "$certificate_public_key" "$private_public_key"
unset REDPANDA_TLS_CA_B64 REDPANDA_TLS_CERT_B64 REDPANDA_TLS_KEY_B64

config_file="$runtime_directory/redpanda.yaml"
cat >"$config_file" <<YAML
redpanda:
  data_directory: ${data_directory}
  node_id: 0
  seed_servers: []
  rpc_server:
    address: 127.0.0.1
    port: ${RPC_PORT}
  advertised_rpc_api:
    address: 127.0.0.1
    port: ${RPC_PORT}
  kafka_api:
    - name: internal
      address: "::"
      port: ${BROKER_PORT}
      authentication_method: sasl
    - name: bootstrap
      address: 127.0.0.1
      port: ${BOOTSTRAP_BROKER_PORT}
      authentication_method: sasl
  advertised_kafka_api:
    - name: internal
      address: ${advertised_host}
      port: ${BROKER_PORT}
    - name: bootstrap
      address: 127.0.0.1
      port: ${BOOTSTRAP_BROKER_PORT}
  kafka_api_tls:
    - name: internal
      enabled: true
      cert_file: ${cert_file}
      key_file: ${key_file}
      truststore_file: ${ca_file}
      require_client_auth: false
    - name: bootstrap
      enabled: true
      cert_file: ${cert_file}
      key_file: ${key_file}
      truststore_file: ${ca_file}
      require_client_auth: false
  admin:
    - address: 127.0.0.1
      port: ${ADMIN_PORT}
  developer_mode: false
  enable_sasl: true
  auto_create_topics_enabled: false
  admin_api_require_auth: false
  superusers:
    - "${bootstrap_username}"
  default_topic_partitions: 3
  default_topic_replications: 1
  transaction_coordinator_replication: 1
  id_allocator_replication: 1
  group_topic_partitions: 3
  log_segment_size: 134217728
  storage_min_free_bytes: 536870912
  write_caching_default: false
YAML
chmod 0400 "$config_file"

# Railway does not route a deployment back to its own private DNS while that
# deployment is still passing the initial healthcheck. Provisioning therefore
# uses a TLS/SCRAM loopback listener; cross-service connectivity is proved by
# the dedicated consumer before any producer relay is enabled.
export RPK_BROKERS="127.0.0.1:${BOOTSTRAP_BROKER_PORT}"
export RPK_TLS_ENABLED=true
export RPK_TLS_CA="$ca_file"
export RPK_TLS_INSECURE_SKIP_VERIFY=false
export RPK_SASL_MECHANISM=SCRAM-SHA-512
export RPK_ADMIN_HOSTS="127.0.0.1:${ADMIN_PORT}"

run_as_bootstrap() {
  RPK_USER="$bootstrap_username" RPK_PASS="$bootstrap_password" command "$@"
}

run_as_application() {
  RPK_USER="$app_username" RPK_PASS="$app_password" command "$@"
}

run_on_local_admin() {
  env \
    -u RPK_BROKERS \
    -u RPK_TLS_ENABLED \
    -u RPK_TLS_CA \
    -u RPK_TLS_INSECURE_SKIP_VERIFY \
    -u RPK_SASL_MECHANISM \
    -u RPK_USER \
    -u RPK_PASS \
    RPK_ADMIN_HOSTS="127.0.0.1:${ADMIN_PORT}" \
    "$@"
}

/usr/local/bin/busybox httpd -f -p "0.0.0.0:${PORT}" -h "$health_directory" &
http_pid=$!

RP_BOOTSTRAP_USER="$bootstrap_credential" rpk redpanda start \
  --config "$config_file" \
  --smp "$REDPANDA_SMP" \
  --memory "${REDPANDA_MEMORY_MB}M" \
  --reserve-memory "${REDPANDA_RESERVE_MEMORY_MB}M" \
  --overprovisioned \
  --check=false &
broker_pid=$!
unset bootstrap_credential

ready=false
for _ in $(seq 1 60); do
  kill -0 "$broker_pid" 2>/dev/null || fail "REDPANDA_EXITED_DURING_STARTUP"
  if curl --fail --silent --show-error \
    "http://127.0.0.1:${ADMIN_PORT}/v1/status/ready" >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 2
done
[[ "$ready" == "true" ]] || fail "REDPANDA_STARTUP_TIMEOUT"

# The Admin API is loopback-only and does not require auth. Reconcile both
# users on every boot so a same-name secret rotation is restart-safe even when
# the persistent cluster already exists.
users_json="$(run_on_local_admin timeout 10s rpk security user list --format json)" || \
  fail "REDPANDA_USER_CATALOG_UNAVAILABLE"
if grep -Fq "\"${bootstrap_username}\"" <<<"$users_json"; then
  run_on_local_admin timeout 10s rpk security user update "$bootstrap_username" \
    --new-password "$bootstrap_password" \
    --mechanism SCRAM-SHA-512 >/dev/null 2>&1 || \
    fail "REDPANDA_BOOTSTRAP_USER_UPDATE_FAILED"
else
  run_on_local_admin timeout 10s rpk security user create "$bootstrap_username" \
    --password "$bootstrap_password" \
    --mechanism SCRAM-SHA-512 >/dev/null 2>&1 || \
    fail "REDPANDA_BOOTSTRAP_USER_CREATE_FAILED"
fi

run_as_bootstrap timeout 15s rpk cluster health --exit-when-healthy \
  >/dev/null 2>&1 || fail "REDPANDA_CLUSTER_UNHEALTHY"

# The Admin API health above does not exercise Kafka. This probe validates the
# broker protocol, TLS, and SCRAM on the loopback bootstrap listener. The
# external dual-stack path is a separate rollout gate owned by the consumer.
kafka_api_ready=false
for _ in $(seq 1 30); do
  if run_as_bootstrap timeout 5s rpk cluster info >/dev/null 2>&1; then
    kafka_api_ready=true
    break
  fi
  sleep 2
done
[[ "$kafka_api_ready" == "true" ]] || \
  fail "REDPANDA_KAFKA_API_UNREACHABLE"

users_json="$(run_on_local_admin timeout 10s rpk security user list --format json)" || \
  fail "REDPANDA_USER_CATALOG_UNAVAILABLE"
if grep -Fq "\"${app_username}\"" <<<"$users_json"; then
  run_on_local_admin timeout 10s rpk security user update "$app_username" \
    --new-password "$app_password" \
    --mechanism SCRAM-SHA-512 >/dev/null 2>&1 || \
    fail "REDPANDA_APP_USER_UPDATE_FAILED"
else
  run_on_local_admin timeout 10s rpk security user create "$app_username" \
    --password "$app_password" \
    --mechanism SCRAM-SHA-512 >/dev/null 2>&1 || \
    fail "REDPANDA_APP_USER_CREATE_FAILED"
fi

source_topics_created=false
for _ in $(seq 1 3); do
  if run_as_bootstrap timeout 30s rpk topic create "${SOURCE_TOPICS[@]}" \
    --if-not-exists \
    --partitions 3 \
    --replicas 1 \
    --topic-config cleanup.policy=delete \
    --topic-config compression.type=lz4 \
    --topic-config segment.ms="$TOPIC_SEGMENT_MS" \
    --topic-config retention.ms="$SOURCE_RETENTION_MS" \
    --topic-config retention.bytes="$SOURCE_RETENTION_BYTES_PER_PARTITION" \
    >/dev/null 2>&1; then
    source_topics_created=true
    break
  fi
  sleep 2
done
[[ "$source_topics_created" == "true" ]] || \
  fail "REDPANDA_SOURCE_TOPICS_CREATE_FAILED"

dlq_topic_created=false
for _ in $(seq 1 3); do
  if run_as_bootstrap timeout 30s rpk topic create "$DLQ_TOPIC" \
    --if-not-exists \
    --partitions 3 \
    --replicas 1 \
    --topic-config cleanup.policy=delete \
    --topic-config compression.type=lz4 \
    --topic-config segment.ms="$TOPIC_SEGMENT_MS" \
    --topic-config retention.ms="$DLQ_RETENTION_MS" \
    --topic-config retention.bytes="$DLQ_RETENTION_BYTES_PER_PARTITION" \
    >/dev/null 2>&1; then
    dlq_topic_created=true
    break
  fi
  sleep 2
done
[[ "$dlq_topic_created" == "true" ]] || \
  fail "REDPANDA_DLQ_TOPIC_CREATE_FAILED"

# --if-not-exists does not repair configuration drift on existing topics.
run_as_bootstrap timeout 15s rpk topic alter-config "${SOURCE_TOPICS[@]}" \
  --no-confirm \
  --set cleanup.policy=delete \
  --set compression.type=lz4 \
  --set segment.ms="$TOPIC_SEGMENT_MS" \
  --set retention.ms="$SOURCE_RETENTION_MS" \
  --set retention.bytes="$SOURCE_RETENTION_BYTES_PER_PARTITION" \
  >/dev/null 2>&1 || fail "REDPANDA_SOURCE_TOPICS_RECONCILE_FAILED"
run_as_bootstrap timeout 15s rpk topic alter-config "$DLQ_TOPIC" \
  --no-confirm \
  --set cleanup.policy=delete \
  --set compression.type=lz4 \
  --set segment.ms="$TOPIC_SEGMENT_MS" \
  --set retention.ms="$DLQ_RETENTION_MS" \
  --set retention.bytes="$DLQ_RETENTION_BYTES_PER_PARTITION" \
  >/dev/null 2>&1 || fail "REDPANDA_DLQ_TOPIC_RECONCILE_FAILED"

all_topics_csv="$(IFS=,; printf '%s' "${SOURCE_TOPICS[*]},${DLQ_TOPIC}")"
# Rebuild the application principal's complete ACL set. This removes stale
# grants or denies left by an interrupted/manual configuration change.
run_as_bootstrap timeout 10s rpk security acl delete \
  --allow-principal "User:${app_username}" \
  --no-confirm >/dev/null 2>&1 || fail "REDPANDA_APP_ALLOW_ACL_RESET_FAILED"
run_as_bootstrap timeout 10s rpk security acl delete \
  --deny-principal "User:${app_username}" \
  --no-confirm >/dev/null 2>&1 || fail "REDPANDA_APP_DENY_ACL_RESET_FAILED"
run_as_bootstrap timeout 10s rpk security acl create \
  --allow-principal "User:${app_username}" \
  --operation read \
  --operation write \
  --operation describe \
  --topic "$all_topics_csv" >/dev/null 2>&1 || \
  fail "REDPANDA_APP_TOPIC_ACL_FAILED"
run_as_bootstrap timeout 10s rpk security acl create \
  --allow-principal "User:${app_username}" \
  --operation read \
  --operation describe \
  --resource-pattern-type prefixed \
  --group "restaurant-os." >/dev/null 2>&1 || \
  fail "REDPANDA_APP_GROUP_ACL_FAILED"
run_as_bootstrap timeout 10s rpk security acl create \
  --allow-principal "User:${app_username}" \
  --operation idempotent-write \
  --cluster >/dev/null 2>&1 || \
  fail "REDPANDA_APP_IDEMPOTENT_WRITE_ACL_FAILED"

topic_catalog="$(run_as_application timeout 10s rpk topic list --format json \
  2>/dev/null)" || fail "REDPANDA_APP_ACCESS_PROBE_FAILED"
for expected_topic in "${SOURCE_TOPICS[@]}" "$DLQ_TOPIC"; do
  grep -Fq "\"${expected_topic}\"" <<<"$topic_catalog" || \
    fail "REDPANDA_TOPIC_CATALOG_INCOMPLETE"
done

health_monitor() {
  while kill -0 "$broker_pid" 2>/dev/null; do
    if curl --fail --silent \
      "http://127.0.0.1:${ADMIN_PORT}/v1/status/ready" >/dev/null 2>&1 && \
      run_as_bootstrap timeout 5s rpk cluster health --exit-when-healthy \
        >/dev/null 2>&1 && \
      run_as_application timeout 5s rpk topic list --format json \
        >/dev/null 2>&1; then
      printf 'ready\n' >"${health_file}.tmp"
      mv -f "${health_file}.tmp" "$health_file"
    else
      rm -f "$health_file" "${health_file}.tmp"
    fi
    sleep 5
  done
  rm -f "$health_file" "${health_file}.tmp"
}

health_monitor &
monitor_pid=$!

for _ in $(seq 1 10); do
  [[ -f "$health_file" ]] && break
  kill -0 "$monitor_pid" 2>/dev/null || fail "REDPANDA_HEALTH_MONITOR_EXITED"
  sleep 1
done
[[ -f "$health_file" ]] || fail "REDPANDA_READINESS_PROBE_FAILED"

printf 'BROKER_READY:tls=true,sasl=SCRAM-SHA-512,topics=%d,replicas=1\n' \
  "$(( ${#SOURCE_TOPICS[@]} + 1 ))"

set +e
stopped_pid=""
wait -n -p stopped_pid "$broker_pid" "$http_pid" "$monitor_pid"
stopped_exit_code=$?
set -e

if [[ "$stopped_pid" == "$broker_pid" && "$stopped_exit_code" != "0" ]]; then
  cleanup "$stopped_exit_code"
fi
cleanup 1
