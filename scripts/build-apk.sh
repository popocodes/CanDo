#!/usr/bin/env bash
# Builds the Android app (APK) with every screen, picture and sound inside it.
# The server address is only used to sync family data.
#   Usage: bash scripts/build-apk.sh [server address]     (default: https://candostar.com)
# Needs: Node.js, Java 21 (JAVA_HOME) and the Android SDK (ANDROID_HOME).
set -euo pipefail
SERVER="${1:-https://candostar.com}"
cd "$(dirname "$0")/.."
export JAVA_HOME="${JAVA_HOME:-$HOME/.jdk-21}" ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
[ -d node_modules ] || npm install
CANDO_SERVER="$SERVER" node scripts/buildWeb.js
npx cap sync android
(cd android && ./gradlew clean assembleDebug -q)
OUT="CanDo-$(echo "$SERVER" | sed -E 's#https?://##; s#[/:]+#-#g').apk"
cp android/app/build/outputs/apk/debug/app-debug.apk "$OUT"
echo "Built $OUT (server: $SERVER)"
