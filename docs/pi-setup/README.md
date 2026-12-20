# Alpine Linux on the original Raspberry Pi Zero

Headless install of **Alpine Linux 3.25.1 (`armhf`)** on an original Pi Zero (BCM2835, ARMv6, no onboard Wi-Fi; a USB
Wi-Fi dongle is used). No screen, keyboard or HDMI cable needed. The result is a permanent ("sys") install on the SD card
with Wi-Fi and password SSH, ready for the garage door server.

1. Prepare the card, on either:
   - **Windows:** [BUILD-WINDOWS.md](BUILD-WINDOWS.md)
   - **Linux:** [BUILD-LINUX.md](BUILD-LINUX.md)
2. Install on the Pi: [PI-INSTALL.md](PI-INSTALL.md)

## Downloads

Step 1 of either build guide downloads Alpine's Raspberry Pi tarball (`alpine-rpi-<version>-armhf.tar.gz`, about 70 MB)
and its `.sha256` checksum into a folder **outside this repo** (`$HOME\alpine-pi-zero` or `~/alpine-pi-zero`).
`armhf` is the build for Pi Zero / Pi 1; `armv7` won't boot on them.

Both guides set the version in one place at the top of step 1, so a newer Alpine release only needs that changed.

Tested 2026-12-19: Alpine 3.25.1, card built with the Windows guide, original Pi Zero with a TP-Link mini USB Wi-Fi dongle
(worked without extra firmware).

## After the install

For the garage server, run [`Tools/setup_alpine.sh`](../../Tools/setup_alpine.sh) on the Pi (see the main README). It does
the package, I2C and permission setup below for you. The manual commands here are for testing hardware by hand.

Quick check that the Pi can drive the Front Lights relay on **GPIO 6** (on = `1`, per the deployed config's `triggerState`):

`libgpiod` comes from Alpine's **community** repo. [PI-INSTALL.md](PI-INSTALL.md) step 2 turns it on.

```sh
doas apk add libgpiod
gpiodetect
doas gpioset -c gpiochip0 6=1    # lights on; holds until Ctrl+C
doas gpioset -c gpiochip0 6=0    # lights off; Ctrl+C to exit
```

`gpioset` (libgpiod 2.x) keeps the pin set only while it runs. After Ctrl+C the pin is released and may stay at its last
level, so finish with the `6=0` command. Don't run this while the old garage service is controlling the pin.

Door relays (52Pi EP-0099 I2C board at `0x10`; register `0x01` = Left, `0x02` = Center, `0x03` = Right).
**Each press really moves a door: make sure it's clear.**

```sh
doas apk add i2c-tools
grep -i include /boot/config.txt          # must show: include usercfg.txt
echo 'dtparam=i2c_arm=on' | doas tee -a /boot/usercfg.txt
echo i2c-dev | doas tee -a /etc/modules
doas reboot
# after the reboot:
doas i2cdetect -y 1                        # "10" should appear in the grid
doas i2cset -y 1 0x10 0x01 0xff; sleep 1; doas i2cset -y 1 0x10 0x01 0x00   # press Left
```

Release every relay if one sticks: `for r in 1 2 3 4; do doas i2cset -y 1 0x10 0x0$r 0x00; done`

Then continue with the garage server setup in [../../TODO.md](../../TODO.md) (steps 1c–1d and 7).

## Why the tarball and not the image

The `.img.gz` (and Raspberry Pi Imager) makes a 129 MB FAT16 boot partition. A permanent install puts the kernel there,
and it runs out of space during the install and on kernel updates. The tarball lets you choose the size: these guides use **1 GB**.

## Links

- Downloads: https://alpinelinux.org/downloads/ (Raspberry Pi → armhf)
- Alpine wiki, Raspberry Pi: https://wiki.alpinelinux.org/wiki/Raspberry_Pi
- Headless bootstrap: https://github.com/macmpi/alpine-linux-headless-bootstrap
