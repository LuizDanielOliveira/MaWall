#!/bin/sh
set -eu

readonly expected_mount="/var/lib/mawall-synthetic"
readonly runtime_uid="10003"
readonly runtime_gid="10003"

# Railway mounts volumes as root. The image starts only long enough as root to
# validate and hand ownership of this one directory to the fixed runtime UID;
# Node itself never runs privileged.
if [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != "${expected_mount}" ]; then
  printf '%s\n' 'SYNTHETIC_REQUIRED_VOLUME_MISSING' >&2
  exit 70
fi
if [ ! -d "${expected_mount}" ] || [ -L "${expected_mount}" ]; then
  printf '%s\n' 'SYNTHETIC_REQUIRED_VOLUME_INVALID' >&2
  exit 70
fi

chown "${runtime_uid}:${runtime_gid}" "${expected_mount}"
chmod 0700 "${expected_mount}"

exec setpriv \
  --reuid="${runtime_uid}" \
  --regid="${runtime_gid}" \
  --clear-groups \
  --no-new-privs \
  -- "$@"
