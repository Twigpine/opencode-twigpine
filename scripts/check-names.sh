#!/bin/sh
# Fail if the project's old name appears anywhere in tracked files.
# The word is assembled from two halves so this file does not match itself.
set -eu
old="git""lawb"
if git grep -n -i -I -e "$old" -- . ; then
  echo "error: the old project name appears in the files above" >&2
  exit 1
fi
if git ls-files | grep -i -e "$old"; then
  echo "error: the old project name appears in the file paths above" >&2
  exit 1
fi
echo "ok: no old-name mentions"
