#!/bin/sh
# Install or update GHBuddy on Linux (x86_64 or arm64):
#   curl -fsSL https://raw.githubusercontent.com/arshadm/ghbuddy/main/install.sh | sh
#
# Debian, Ubuntu and derivatives: the .deb, with apt (it pulls in WebKitGTK).
# Fedora, RHEL, openSUSE: the .rpm, with dnf or zypper.
# Anything else: the AppImage in ~/.local/bin, with a menu entry (no sudo).
# Every download is checked against the sha256 GitHub publishes for it.
#
# Environment:
#   GHBUDDY_VERSION=0.1.0   install that version instead of the latest release
#   GHBUDDY_APPIMAGE=1      install the AppImage even where apt, dnf or zypper exist
set -eu

REPO=arshadm/ghbuddy
API=https://api.github.com/repos/$REPO

say() { printf '%s\n' "$*"; }
die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }

download() {
  if has curl; then
    curl -fsSL --retry 3 -o "$2" "$1"
  elif has wget; then
    wget -q -O "$2" "$1"
  else
    die "curl or wget is needed to download GHBuddy."
  fi
}

sha256() {
  if has sha256sum; then
    sha256sum "$1" | cut -d' ' -f1
  elif has shasum; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    die "sha256sum (coreutils) is needed to check the download."
  fi
}

as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif has sudo; then
    sudo "$@"
  else
    die "sudo is needed to install the package. Run as root, or install the AppImage for your user: GHBUDDY_APPIMAGE=1"
  fi
}

# Everything runs from here, once the whole script has been read (curl | sh).
main() {
  [ "$(uname -s)" = Linux ] || die "this installer is for Linux. On macOS, download the .dmg from https://github.com/$REPO/releases"

  case "$(uname -m)" in
    x86_64 | amd64) DEB_ARCH=amd64 RPM_ARCH=x86_64 IMG_ARCH=amd64 ;;
    aarch64 | arm64) DEB_ARCH=arm64 RPM_ARCH=aarch64 IMG_ARCH=aarch64 ;;
    *) die "GHBuddy is built for x86_64 and arm64, and this machine is $(uname -m)." ;;
  esac

  if [ -n "${GHBUDDY_VERSION:-}" ]; then
    RELEASE_URL=$API/releases/tags/v${GHBUDDY_VERSION#v}
  else
    RELEASE_URL=$API/releases/latest
  fi

  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT INT TERM
  download "$RELEASE_URL" "$TMP/release.json" || die "could not read the release from $RELEASE_URL"

  # Pick the package kind.
  KIND=appimage
  if [ "${GHBUDDY_APPIMAGE:-}" != 1 ]; then
    if has apt-get && has dpkg; then KIND=deb
    elif has dnf || has zypper; then KIND=rpm
    fi
  fi
  case "$KIND" in
    deb) PATTERN="_${DEB_ARCH}\\.deb\$" ;;
    rpm) PATTERN="\\.${RPM_ARCH}\\.rpm\$" ;;
    appimage) PATTERN="_${IMG_ARCH}\\.AppImage\$" ;;
  esac

  # Asset name, URL and digest, without needing jq: one JSON field per line.
  tr ',' '\n' <"$TMP/release.json" | sed -n 's/^ *"\(name\|browser_download_url\|digest\)": *"\(.*\)"/\1 \2/p' >"$TMP/fields"
  URL=$(grep '^browser_download_url ' "$TMP/fields" | cut -d' ' -f2 | grep -E "$PATTERN" | head -n 1 || true)
  [ -n "$URL" ] || die "no $KIND package for this machine in the release."
  FILE=${URL##*/}
  # The digest follows the asset's name in the API's field order; take the one right after it.
  DIGEST=$(awk -v f="$FILE" '$1=="name" {cur=$2} $1=="digest" && cur==f {sub("sha256:","",$2); print $2; exit}' "$TMP/fields")

  say "Downloading $FILE…"
  download "$URL" "$TMP/$FILE"
  if [ -n "$DIGEST" ]; then
    [ "$(sha256 "$TMP/$FILE")" = "$DIGEST" ] || die "checksum mismatch for $FILE."
  else
    say "Warning: GitHub published no checksum for $FILE; not verified." >&2
  fi

  case "$KIND" in
    deb) as_root apt-get install -y "$TMP/$FILE" ;;
    rpm)
      if has dnf; then as_root dnf install -y "$TMP/$FILE"
      else as_root zypper --non-interactive install --allow-unsigned-rpm "$TMP/$FILE"
      fi
      ;;
    appimage)
      BIN=$HOME/.local/bin
      APPS=${XDG_DATA_HOME:-$HOME/.local/share}/applications
      mkdir -p "$BIN" "$APPS"
      install -m 755 "$TMP/$FILE" "$BIN/ghbuddy.AppImage"
      cat >"$APPS/ghbuddy.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=GHBuddy
Comment=GitHub reviews and workflows on the desktop
Exec=$BIN/ghbuddy.AppImage
Terminal=false
Categories=Development;
DESKTOP
      say "Installed to $BIN/ghbuddy.AppImage (AppImages need FUSE 2: libfuse2 / fuse-libs)."
      ;;
  esac

  say "GHBuddy is installed. It uses your GitHub CLI login: run \`gh auth login\` if you haven't."
}

main "$@"
