#!/bin/sh
# setup_alpine.sh: prepare an Alpine Linux Pi (armhf, sys install) to run the garage server.
#
# Run it once on the Pi after the OS install in docs/pi-setup/:
#     doas sh setup_alpine.sh
#
# Safe to run again: every step checks first and skips what's already done.
#
# What it does:
#   1. Turns on the community repo (libgpiod and i2c-tools live there).
#   2. Installs nodejs (no npm, see below), libgpiod (gpioset/gpioget/gpiomon) and i2c-tools (i2cset/i2cdetect),
#      and checks that Node really runs JavaScript.
#   3. Enables I2C: dtparam=i2c_arm=on in /boot/usercfg.txt, i2c-dev in /etc/modules.
#   4. Lets the gpio and i2c groups use /dev/gpiochip* and /dev/i2c-* (mdev or udev rules).
#   5. Creates the "garage" system user (no login, no root), in the gpio and i2c groups, home /opt/garage.
#   6. Read-only checks as "garage": Node version, GPIO chips, the door sensor pin, the I2C relay board.
#
# It never moves a door or switches a light. The service, firewall and deploy are TODO step 7.

set -eu

GARAGE_USER=garage
GARAGE_HOME=/opt/garage
I2C_BUS=1
RELAY_ADDR=10        # EP-0099 relay board, as shown by i2cdetect (0x10)
SENSOR_PIN=17        # door sensor input

REBOOT_NEEDED=0

say()  { printf '\n==> %s\n' "$*"; }
ok()   { printf '    ok: %s\n' "$*"; }
warn() { printf '    WARNING: %s\n' "$*"; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- preflight
[ "$(id -u)" -eq 0 ] || die "run as root: doas sh $0"
[ -f /etc/alpine-release ] || die "this script is for Alpine Linux"
grep -q ' /boot ' /proc/mounts || die "/boot is not mounted (expected the sys install from docs/pi-setup)"
say "Alpine $(cat /etc/alpine-release) on $(apk --print-arch)"

# ---------------------------------------------------------------- 1. community repo
say "Community repo"
REPOS=/etc/apk/repositories
if grep -Eq '^[[:space:]]*#.*/community[[:space:]]*$' "$REPOS"; then
    sed -i 's|^[[:space:]]*#[[:space:]]*\(.*/community\)[[:space:]]*$|\1|' "$REPOS"
    ok "turned on"
fi
grep -Eq '^[^#]*/community[[:space:]]*$' "$REPOS" || die "no community line in $REPOS: run setup-apkrepos and enable community"
ok "$(grep -E '^[^#]*/community' "$REPOS")"

# ---------------------------------------------------------------- 2. packages
say "Packages"
apk update
# No npm: on the original Pi Zero (ARMv6) npm crashes inside V8. The server's packages are plain JS,
# installed on the build PC and shipped with the build (see TODO step 7).
apk add nodejs libgpiod i2c-tools
NODE_VERSION=$(node --version)
NODE_MAJOR=$(echo "$NODE_VERSION" | sed 's/^v\([0-9]*\).*/\1/')
ok "node $NODE_VERSION"
[ "$NODE_MAJOR" -ge 22 ] || warn "Node $NODE_VERSION is older than the plan expects (26 on Alpine 3.25)"
# `node --version` doesn't really start the JS engine; run real code.
if JS_OUT=$(node -e 'let x = 0; for (let i = 0; i < 100000; i++) x += i; console.log(x)' 2>&1) && [ "$JS_OUT" = "4999950000" ]; then
    ok "node runs JavaScript"
else
    warn "node can't run JavaScript on this CPU: $JS_OUT"
fi

# ---------------------------------------------------------------- 3. I2C
say "I2C"
USERCFG=/boot/usercfg.txt
grep -q '^include usercfg.txt' /boot/config.txt || warn "/boot/config.txt has no 'include usercfg.txt': the I2C setting would be ignored"
if ! grep -q '^dtparam=i2c_arm=on' "$USERCFG" 2>/dev/null; then
    echo 'dtparam=i2c_arm=on' >> "$USERCFG"
    ok "added dtparam=i2c_arm=on to $USERCFG"
    REBOOT_NEEDED=1
else
    ok "dtparam=i2c_arm=on already in $USERCFG"
fi
if grep -q 'gpio-no-irq' /boot/config.txt "$USERCFG" 2>/dev/null; then
    warn "found gpio-no-irq (an old rpio workaround): remove it, libgpiod doesn't need it"
fi
if ! grep -qx 'i2c-dev' /etc/modules; then
    echo 'i2c-dev' >> /etc/modules
    ok "added i2c-dev to /etc/modules"
fi
modprobe i2c-dev 2>/dev/null || true

# ---------------------------------------------------------------- 4. device permissions
say "Device permissions"
addgroup -S gpio 2>/dev/null || true
addgroup -S i2c  2>/dev/null || true

if rc-update show sysinit 2>/dev/null | grep -qw udev || rc-update show 2>/dev/null | grep -qw udev; then
    RULES=/etc/udev/rules.d/60-garage.rules
    cat > "$RULES" <<'EOF'
# garage server: let the gpio and i2c groups use the GPIO chips and I2C buses
SUBSYSTEM=="gpio", KERNEL=="gpiochip*", GROUP="gpio", MODE="0660"
SUBSYSTEM=="i2c-dev", KERNEL=="i2c-[0-9]*", GROUP="i2c", MODE="0660"
EOF
    udevadm control --reload 2>/dev/null || true
    udevadm trigger 2>/dev/null || true
    ok "udev rules in $RULES"
else
    MDEVCONF=/etc/mdev.conf
    touch "$MDEVCONF"
    if ! grep -q '^# garage server' "$MDEVCONF"; then
        # mdev uses the first matching line, so ours go at the top.
        cp "$MDEVCONF" "$MDEVCONF.bak-garage"
        {
            echo '# garage server: let the gpio and i2c groups use the GPIO chips and I2C buses'
            echo 'gpiochip[0-9]*  root:gpio 0660'
            echo 'i2c-[0-9]*      root:i2c  0660'
            echo
            cat "$MDEVCONF.bak-garage"
        } > "$MDEVCONF"
        ok "mdev rules added at the top of $MDEVCONF (backup: $MDEVCONF.bak-garage)"
    else
        ok "mdev rules already in $MDEVCONF"
    fi
fi

# Apply now too, so no reboot is needed for permissions.
for dev in /dev/gpiochip*; do
    [ -e "$dev" ] && chgrp gpio "$dev" && chmod 0660 "$dev"
done
for dev in /dev/i2c-*; do
    [ -e "$dev" ] && chgrp i2c "$dev" && chmod 0660 "$dev"
done
ls -l /dev/gpiochip* /dev/i2c-* 2>/dev/null | sed 's/^/    /' || true

# ---------------------------------------------------------------- 5. garage user
say "User '$GARAGE_USER'"
addgroup -S "$GARAGE_USER" 2>/dev/null || true
if ! id "$GARAGE_USER" >/dev/null 2>&1; then
    adduser -S -D -H -h "$GARAGE_HOME" -s /sbin/nologin -G "$GARAGE_USER" "$GARAGE_USER"
    ok "created"
fi
addgroup "$GARAGE_USER" gpio 2>/dev/null || true
addgroup "$GARAGE_USER" i2c  2>/dev/null || true
mkdir -p "$GARAGE_HOME"
chown "$GARAGE_USER:$GARAGE_USER" "$GARAGE_HOME"
chmod 0750 "$GARAGE_HOME"
ok "$(id "$GARAGE_USER")"
ok "home $GARAGE_HOME"

# ---------------------------------------------------------------- 6. checks (read-only)
say "Checks as '$GARAGE_USER' (read-only: nothing moves)"
as_garage() { su -s /bin/sh -c "$1" "$GARAGE_USER"; }

as_garage 'node --version' >/dev/null && ok "garage can run node"

if as_garage 'gpiodetect' >/dev/null 2>&1; then
    ok "GPIO chips: $(as_garage 'gpiodetect' | head -n 1)"
    SENSOR=$(as_garage "gpioget -c gpiochip0 $SENSOR_PIN" 2>/dev/null || echo "unreadable")
    ok "door sensor GPIO $SENSOR_PIN reads: $SENSOR"
else
    warn "garage can't open /dev/gpiochip*: check the group and permissions above"
fi

if [ -e "/dev/i2c-$I2C_BUS" ]; then
    if as_garage "i2cdetect -y $I2C_BUS" | grep -q " $RELAY_ADDR "; then
        ok "relay board found at 0x$RELAY_ADDR on I2C bus $I2C_BUS"
    else
        warn "relay board 0x$RELAY_ADDR not found on bus $I2C_BUS (power, wiring, or garage can't open /dev/i2c-$I2C_BUS)"
    fi
else
    warn "/dev/i2c-$I2C_BUS doesn't exist yet: reboot, then run this script again to check"
    REBOOT_NEEDED=1
fi

# ---------------------------------------------------------------- done
say "Done"
if [ "$REBOOT_NEEDED" -eq 1 ]; then
    echo "    Reboot to turn on I2C (doas reboot), then run this script again: it should finish with no warnings."
else
    echo "    No reboot needed."
fi
