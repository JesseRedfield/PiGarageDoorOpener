# Build the SD card on Linux

Prepares an Alpine Linux 3.25.1 SD card for an **original Raspberry Pi Zero** (ARMv6, `armhf`), set up to boot headless:
it joins your Wi-Fi and opens SSH on first boot, with no screen or keyboard.

This guide only makes the **boot partition**, the same as the Windows guide, so both end with an identical card and
**[PI-INSTALL.md](PI-INSTALL.md)** works for either.

Layout of the finished card:

| Partition | Size | Type | Made by |
|---|---|---|---|
| p1 `PIBOOT` | 1 GB | FAT32 | this guide |
| p2 `alpine-root` | 12 GB | ext4 | the Pi ([PI-INSTALL.md](PI-INSTALL.md)) |
| (free) | the rest | unallocated | leave it: it reduces SD card wear |

> Don't use the `.img.gz` / Raspberry Pi Imager. It makes a 129 MB boot partition, which is too small for a permanent
> ("sys") install and for kernel updates.

Needs: `sfdisk` (util-linux), `mkfs.vfat` (dosfstools), `wget`, `tar`. On Ubuntu/Kubuntu: `sudo apt install dosfstools`.

---

## 1. Download and verify Alpine

These guides were written for **3.25.1**. For a newer release, check https://alpinelinux.org/downloads/
(Raspberry Pi → **armhf**) and change `VER` and `BRANCH` below. Everything else stays the same.

```bash
mkdir -p ~/alpine-pi-zero && cd ~/alpine-pi-zero
VER=3.25.1
BRANCH=v3.25
FILE=alpine-rpi-$VER-armhf.tar.gz
url=https://dl-cdn.alpinelinux.org/alpine/$BRANCH/releases/armhf/$FILE
wget -nc "$url"
wget -O "$FILE.sha256" "$url.sha256"
sha256sum -c "$FILE.sha256"
```

- It downloads the tarball (about 70 MB) only if it isn't already in the folder, and always fetches the checksum.
- It must print **`OK`**. If not, delete the tarball and run the block again.
- In step 4 below, `$FILE` is the tarball, so run it in the same terminal or set `FILE` again.

## 2. Find the SD card

```bash
lsblk -o NAME,SIZE,TYPE,LABEL,MOUNTPOINT
```

Find the SD card (about 14–16 GB, usually `sdb` or `mmcblk0`). **If you're not sure which one it is, stop.**
The next step erases the disk you pick. Then set it, replacing `sdX`:

```bash
DEV=/dev/sdX
```

For an `mmcblk0`-style device the partitions are `mmcblk0p1`, so use `P=${DEV}p` below; for `sdX` use `P=$DEV`:

```bash
P=$DEV        # or: P=${DEV}p
```

## 3. Wipe the card and make the boot partition

```bash
sudo umount ${P}* 2>/dev/null
sudo wipefs -a $DEV
echo 'start=2048, size=1024M, type=c, bootable' | sudo sfdisk $DEV
sudo mkfs.vfat -F 32 -n PIBOOT ${P}1
```

- The label must not be `boot`: a Pi firmware bug stops it loading the kernel from a folder with the same name as the label.
- Use `sfdisk`, not BusyBox `fdisk`. BusyBox `fdisk` defaults to cylinders and can place partitions in the wrong spot.

## 4. Put Alpine on the boot partition

```bash
sudo mkdir -p /mnt/piboot
sudo mount ${P}1 /mnt/piboot
sudo tar -xzf ~/alpine-pi-zero/"$FILE" -C /mnt/piboot --no-same-owner
```

## 5. Add the headless bootstrap files

These use [alpine-linux-headless-bootstrap](https://github.com/macmpi/alpine-linux-headless-bootstrap) (MIT). It brings up
Wi-Fi and SSH on first boot, for the install only. Nothing from it is kept after the permanent install.

```bash
sudo wget -O /mnt/piboot/headless.apkovl.tar.gz https://github.com/macmpi/alpine-linux-headless-bootstrap/raw/main/headless.apkovl.tar.gz
sudo touch /mnt/piboot/opt-out

read -p "Wi-Fi name (SSID): " SSID; read -s -p "Wi-Fi password: " PSK; echo
printf 'country=US\nnetwork={\n    ssid="%s"\n    psk="%s"\n}\n' "$SSID" "$PSK" | sudo tee /mnt/piboot/wpa_supplicant.conf >/dev/null
unset PSK
```

- `opt-out` turns off the bootstrap's telemetry and version check.
- `read -s` keeps the password off the screen and out of your shell history.
- No `authorized_keys` file: during the bootstrap, root logs in over SSH with **no password**, on your LAN only, until `setup-alpine` sets one.

## 6. Check and unmount

```bash
ls /mnt/piboot
grep ssid /mnt/piboot/wpa_supplicant.conf
grep -q 'psk=""' /mnt/piboot/wpa_supplicant.conf && echo "PASSWORD MISSING" || echo "password saved"
df -h /mnt/piboot
sync && sudo umount /mnt/piboot
```

You should see `apks`, `boot`, `overlays`, `config.txt`, `cmdline.txt`, `headless.apkovl.tar.gz`, `wpa_supplicant.conf`
and `opt-out`, your SSID, **password saved**, and about **950 MB free**.

**Next:** [PI-INSTALL.md](PI-INSTALL.md)
