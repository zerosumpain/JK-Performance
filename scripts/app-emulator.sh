#!/usr/bin/env bash
# A headless Android emulator for checking the phone app (needs /dev/kvm).
#   scripts/app-emulator.sh setup              # once: JDK, Android SDK and system image into ~/.cache/jk-android (about 10 GB)
#   scripts/app-emulator.sh start              # boots "jk" (Pixel 7, Android 15)
#   scripts/app-emulator.sh adb <args…>        # install, shell input tap x y, …
#   scripts/app-emulator.sh shot <file.png>
#   scripts/app-emulator.sh stop
# Tools and the virtual phone live on the main disk; only 300 MB of libraries go in a
# Docker image, because Docker's own drive is small and shared with live sites.
set -euo pipefail
tools="${JK_ANDROID_TOOLS:-$HOME/.cache/jk-android}"; name=jk-app-emu; image=jk-emu-libs:1; serial=emulator-5570
[ "${1:-}" = setup ] || { [ -f "$tools/env.sh" ] && . "$tools/env.sh"; }
run() { docker exec -e ANDROID_SERIAL=$serial $name "$tools/sdk/platform-tools/adb" "$@"; }
case "${1:-}" in
  setup)
    mkdir -p "$tools/sdk/cmdline-tools" "$tools/dl" "$tools/jdk"
    curl -sSfL -o "$tools/dl/jdk.tgz" 'https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse'
    tar -xzf "$tools/dl/jdk.tgz" -C "$tools/jdk" --strip-components=1
    zip=$(curl -sSf https://dl.google.com/android/repository/repository2-3.xml | grep -oE 'commandlinetools-linux-[0-9]+_latest.zip' | sort -t- -k3 -n | tail -1)
    curl -sSfL -o "$tools/dl/clt.zip" "https://dl.google.com/android/repository/$zip"
    rm -rf "$tools/sdk/cmdline-tools/latest" "$tools/dl/clt"; python3 -I -m zipfile -e "$tools/dl/clt.zip" "$tools/dl/clt"
    mv "$tools/dl/clt/cmdline-tools" "$tools/sdk/cmdline-tools/latest"; chmod +x "$tools"/sdk/cmdline-tools/latest/bin/*
    cat > "$tools/env.sh" <<ENV
export JAVA_HOME=$tools/jdk ANDROID_HOME=$tools/sdk ANDROID_SDK_ROOT=$tools/sdk GRADLE_USER_HOME=$tools/gradle ANDROID_USER_HOME=$tools/user
export PATH=$tools/jdk/bin:$tools/sdk/cmdline-tools/latest/bin:$tools/sdk/platform-tools:$tools/sdk/emulator:\$PATH
ENV
    . "$tools/env.sh"; (yes || true) | sdkmanager --licenses >/dev/null 2>&1
    sdkmanager platform-tools emulator 'platforms;android-37.0' 'build-tools;37.0.0' 'ndk;27.1.12297006' 'system-images;android-35;google_apis;x86_64' >/dev/null
    docker build -q -t $image - <<'DOCKER'
FROM debian:trixie-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends libpulse0 libnss3 libnspr4 libxcomposite1 libxcursor1 libxdamage1 libxi6 libxtst6 libasound2t64 libgl1 libxkbfile1 libx11-xcb1 libxcb-cursor0 libdbus-1-3 libdrm2 libgbm1 libxkbcommon0 >/dev/null && rm -rf /var/lib/apt/lists/*
DOCKER
    ;;
  start)
    # swangle, not swiftshader: the emulator's older drawing code crashes (exit 139) on the app's bar and plates.
    # A phone that was stopped, not shut down, leaves locks that block the next start.
    [ -n "$(docker ps -q --filter "name=^$name$")" ] || rm -rf "$tools"/user/avd/jk.avd/*.lock
    [ -d "$tools/user/avd/jk.avd" ] || { mkdir -p "$tools/user/avd"; echo no | avdmanager create avd -n jk -k 'system-images;android-35;google_apis;x86_64' -d pixel_7 >/dev/null; }
    docker rm -f $name >/dev/null 2>&1 || true
    docker run -d --name $name --network host --device /dev/kvm --user "$(id -u):$(id -g)" --group-add "$(stat -c %g /dev/kvm)" -e HOME="$tools/user" -e ANDROID_HOME="$tools/sdk" -e ANDROID_USER_HOME="$tools/user" -e ANDROID_AVD_HOME="$tools/user/avd" \
      -v "$tools:$tools" $image "$tools/sdk/emulator/emulator" -avd jk -no-window -no-audio -no-boot-anim -gpu swangle_indirect -no-snapshot -memory 3072 -cores 2 -port 5570 >/dev/null
    run wait-for-device
    for _ in $(seq 100); do [ "$(run shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && { echo 'Emulator booted'; exit 0; }; sleep 3; done
    docker logs --tail 20 $name; exit 1 ;;
  adb) shift; run "$@" ;;
  shot) run exec-out screencap -p > "$2" ;;
  stop) docker rm -f $name >/dev/null; echo stopped ;;
  *) sed -n 2,10p "$0"; exit 1 ;;
esac
