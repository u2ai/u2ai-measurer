#!/bin/sh
# The flag of the virtual file system: `node:vfs` of Node.js is experimental, and Node.js
# gives the module only with the flag. The scripts of the house turn it on, so the
# programs of Code Mode may use the VFS.
#
# The flag is unknown to the Node.js older than 26.4, and there it is a fatal error —
# in `NODE_OPTIONS` too. So the version is asked first, and the flag is put only where
# it is known.
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

vfs_flag() {
  # The version of Node.js: `v26.13.1` → major 26, minor 13.
  version=$(node -p "process.versions.node.split('.').slice(0,2).map(Number).join('.')" 2>/dev/null) || version=""
  major=$(echo "$version" | cut -d. -f1)
  minor=$(echo "$version" | cut -d. -f2)
  if [ -n "$major" ] && [ -n "$minor" ]; then
    if [ "$major" -gt 26 ]; then echo "--experimental-vfs"; return 0; fi
    if [ "$major" -eq 26 ] && [ "$minor" -ge 4 ]; then echo "--experimental-vfs"; return 0; fi
  fi
  # The version is unknown or too old: the flag is not put, и программа работает без VFS.
  echo ""
}

flag=$(vfs_flag)
if [ -n "$flag" ]; then
  NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }$flag"
  export NODE_OPTIONS
fi
exec node "$dir/ai-measure.js" "$@"
