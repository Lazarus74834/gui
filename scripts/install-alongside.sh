#!/bin/sh
# Builds this checkout as "Gui Custom.app" in /Applications, next to the normal Gui.app,
# which it never touches. Rebuild after changes the same way:  sh scripts/install-alongside.sh
#
# It's a separate app to macOS (its own bundle id) with its own data folder
# (~/Library/Application Support/Gui Custom), so both can run at once without sharing
# projects' history, chats or settings. Built from source, it never updates itself (only
# official releases do), so an update can't replace it with the official version.
set -eu
cd "$(dirname "$0")/.."

NAME="Gui Custom"
APP_ID="dev.gui.app.custom"

# Command Line Tools don't include actool. Use the installed Xcode for this build.
if [ -z "${DEVELOPER_DIR:-}" ] && ! xcrun --find actool >/dev/null 2>&1; then
  if [ -d /Applications/Xcode.app/Contents/Developer ]; then
    export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
  fi
fi
if ! xcrun actool --version >/dev/null 2>&1; then
  echo "Packaging requires Xcode 26+ with a working actool. Set DEVELOPER_DIR to its Contents/Developer directory." >&2
  exit 1
fi

# No Developer ID certificate needed: the build gets an ad-hoc signature.
export CSC_IDENTITY_AUTO_DISCOVERY="${CSC_IDENTITY_AUTO_DISCOVERY:-false}"
# Gui's mark is purple throughout: in the app (GUI_MARK, src/renderer/src/lib/gui-mark.tsx) and
# its icon (build/custom/icon.icon), to tell the two apart in the Dock and on screen.
GUI_MARK=purple bun run build
# productName names the bundle; extraMetadata.productName is the packaged package.json's,
# which Electron names the data folder after.
bunx --bun electron-builder --mac --dir \
  -c.appId="$APP_ID" \
  -c.productName="$NAME" \
  -c.extraMetadata.productName="$NAME" \
  -c.mac.icon=build/custom/icon.icon \
  -c.directories.output=release-custom

app="release-custom/mac-arm64/$NAME.app"
target="/Applications/$NAME.app"
if [ ! -d "$app" ]; then
  echo "The build didn't produce $app" >&2
  exit 1
fi

# Quit only this copy (by its own bundle id); the normal Gui keeps running. Never replace it
# while it's still open.
running() { osascript -e "application id \"$APP_ID\" is running" 2>/dev/null | grep -q true; }
if running; then
  echo "Quitting $NAME to replace it…"
  osascript -e "with timeout of 10 seconds" -e "tell application id \"$APP_ID\" to quit" \
    -e "end timeout" >/dev/null 2>&1 || true
  waited=0
  while running; do
    if [ "$waited" -ge 60 ]; then
      echo "$NAME is still open. Quit it, then run this again." >&2
      exit 1
    fi
    sleep 0.5
    waited=$((waited + 1))
  done
fi

rm -rf "$target"
ditto "$app" "$target"
echo "Installed $target"
