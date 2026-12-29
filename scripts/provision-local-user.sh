#!/usr/bin/env bash
# Run manually on the Linux agent, NEVER from PiBar. No shell, password or SSH key.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
umask 077
if [[ $# -lt 2 || $# -gt 3 || ! $1 =~ ^pibar_[a-z][a-z0-9_]{0,23}$ || ! $2 =~ ^[1-9][0-9]{3,4}$ || $2 -ge 60000 || ${3:-} != '' && $3 != --apply ]]; then
  echo 'usage: provision-local-user.sh pibar_LOGIN UID(1000..59999) [--apply]' >&2
  exit 2
fi
login=$1 uid=$2 home=/home/$1
if getent passwd "$login" >/dev/null || getent passwd "$uid" >/dev/null || getent group "$login" >/dev/null || [[ -e $home || -L $home ]]; then
  echo 'Refusing existing login, UID, group or home' >&2
  exit 1
fi
printf 'New locked local account %s, uid %s, private home %s\n' "$login" "$uid" "$home"
if [[ ${3:-} != --apply ]]; then echo 'Dry run only'; exit 0; fi
[[ $EUID == 0 && -x /usr/sbin/nologin && -d /home && ! -L /home ]] || exit 1
useradd -u "$uid" -U -d "$home" -m -K HOME_MODE=0700 -s /usr/sbin/nologin -p '!' "$login"
install -d -o "$login" -g "$login" -m 0700 "$home/files"
[[ $(id -u "$login") == "$uid" && $(stat -c '%u:%a' "$home") == "$uid:700" ]]
printf 'Verified. Bind login and UID in PiBar separately.\n'
