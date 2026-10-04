#!/bin/sh
set -eu
operation="$1"
task_data="$2"
task_port="$3"
task_runtime='/mnt/c/Users/Luiz/Documents/GitHub/MaWall/.tmp/comprovacao-operacional-20260915/redis-portable/runtime'
export LD_LIBRARY_PATH="$task_runtime/usr/lib/x86_64-linux-gnu"
if [ "$operation" = 'start' ]; then
  if [ -n "$(ss -H -ltn "sport = :$task_port")" ]; then
    echo 'Disposable Redis port is occupied' >&2
    exit 1
  fi
  mkdir -p "$task_data/redis-data"
  "$task_runtime/usr/bin/redis-server" --bind 127.0.0.1 --port "$task_port" --protected-mode yes --daemonize yes --save '' --appendonly no --dir "$task_data/redis-data" --pidfile "$task_data/redis.pid" --logfile "$task_data/redis.log"
  "$task_runtime/usr/bin/redis-cli" -h 127.0.0.1 -p "$task_port" PING
else
  test -f "$task_data/redis.pid"
  "$task_runtime/usr/bin/redis-cli" -h 127.0.0.1 -p "$task_port" SHUTDOWN NOSAVE
fi