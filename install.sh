#!/bin/sh
# Installs Holon, https://github.com/adam2go/holon
#
#   curl -LsSf https://raw.githubusercontent.com/adam2go/holon/main/install.sh | sh
#
# What it does:
#   1. installs uv (https://docs.astral.sh/uv/) with its official installer, if it is missing
#   2. installs the `holon` command with uv, in an environment of its own; your own Python stays as it is
#
# It does not touch your projects or your agents. Run it again to update. To undo: uv tool uninstall holon-os
set -eu

SOURCE="${HOLON_SOURCE:-holon-os @ https://github.com/adam2go/holon/archive/refs/heads/main.tar.gz}"

say() { printf '%s\n' "$*"; }
get() {
  if command -v curl >/dev/null 2>&1; then curl -LsSf "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then wget -qO "$2" "$1"
  else say "This needs curl or wget."; exit 1; fi
}
find_uv() {
  for p in "$(command -v uv 2>/dev/null || true)" "${XDG_BIN_HOME:-$HOME/.local/bin}/uv" "$HOME/.local/bin/uv" "$HOME/.cargo/bin/uv"; do
    if [ -n "$p" ] && [ -x "$p" ]; then printf '%s' "$p"; return; fi
  done
}

main() {
  uv="$(find_uv)"
  if [ -z "$uv" ]; then
    say "Installing uv, which runs Holon: https://astral.sh/uv/install.sh"
    tmp="$(mktemp)"
    trap 'rm -f "$tmp"' EXIT
    get https://astral.sh/uv/install.sh "$tmp"
    sh "$tmp"
    uv="$(find_uv)"
    [ -n "$uv" ] || { say "uv was installed, but this script cannot find it. Open a new terminal and run this again."; exit 1; }
  fi

  say "Installing Holon"
  "$uv" tool install --quiet --force --reinstall --python '>=3.10' "$SOURCE"
  bin="$("$uv" tool dir --bin)"
  say "Installed $("$bin/holon" --version)"
  say ""
  case ":$PATH:" in
    *":$bin:"*) say "Next: go to a project folder and run  holon" ;;
    *) say "Next: open a new terminal, go to a project folder and run  holon"
       say "If the command is not found, add $bin to your PATH, or run:  uv tool update-shell" ;;
  esac
}

main
