#!/bin/sh
set -u
umask 077
while :; do
  name="/backup/shouji-caixiao-$(date +%Y%m%d-%H%M%S).dump"
  # Keep cleaning archives created by earlier private releases.
  find /backup -maxdepth 1 -type f \( -name 'wenbin-*.dump.tmp' -o -name 'shouji-caixiao-*.dump.tmp' \) -mtime +7 -delete || echo '临时文件清理失败' >&2
  if pg_dump -Fc -f "$name.tmp" && pg_restore --exit-on-error --file=/dev/null "$name.tmp" && mv "$name.tmp" "$name"; then
    echo "Saved $name"
    find /backup -maxdepth 1 -type f \( -name 'wenbin-*.dump' -o -name 'shouji-caixiao-*.dump' \) -mtime +30 -delete || echo '清理过期备份失败，明日再试' >&2
    sleep 86400
  else
    rm -f "$name.tmp" || echo '清理临时文件失败' >&2
    echo "Database backup failed, retrying in 5 minutes" >&2
    sleep 300
  fi
done
