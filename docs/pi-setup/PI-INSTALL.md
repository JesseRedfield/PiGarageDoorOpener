# Install Alpine on the Pi (headless)

Second half of the build. Start with a card made by [BUILD-WINDOWS.md](BUILD-WINDOWS.md) or [BUILD-LINUX.md](BUILD-LINUX.md).

Until step 4 changes the boot config, everything runs from RAM: if something goes wrong, power-cycle the Pi and you're
back at a fresh bootstrap.

Commands in `sh` blocks run **on the Pi** over SSH. `powershell` blocks run on your Windows PC.

---

## 1. First boot

1. Put the card in the Pi. Plug the Wi-Fi dongle into the **USB** port (not PWR) and power it up.
2. Wait 2–3 minutes. The original Zero is slow.
3. Find the Pi's IP in your router's connected-devices list (it shows up as `alpine-headless`). A DHCP reservation for it
   saves hunting for it later.
4. Connect, with no password (press Enter if asked):

```powershell
ssh-keygen -R <pi-ip>
ssh root@<pi-ip>
```

`ssh-keygen -R` clears any old key your PC remembers for that IP, which would otherwise give a "REMOTE HOST
IDENTIFICATION HAS CHANGED" error. That warning is expected here and once more after step 5; after that, take it seriously.

`ssh root@alpine-headless.local` also works if your PC resolves mDNS names.

## 2. `setup-alpine`

```sh
setup-alpine
```

| Prompt | Answer |
|---|---|
| Keyboard layout | `none` |
| Hostname | `garage` |
| Interface | `wlan0`, pick your SSID, enter the Wi-Fi password, `dhcp`, `n` to manual config. SSH may drop here: wait 30 s and reconnect (check the router if the IP changed). |
| Root password | a strong one |
| Timezone | yours, e.g. `America/Chicago` |
| Proxy | `none` |
| NTP client | `chrony`. The Pi has no clock battery, so this matters. |
| APK mirror | `f` (fastest), then **`c`** to enable the **community** repo (checked again just below) |
| Set up a user | `administrator`, with a long, unique password. No SSH key (`none`). |
| SSH server | `openssh` |
| Allow root SSH login | `no` |
| Which disk to use | **type `none`** |
| Where to store configs | **type `none`** |
| APK cache directory | **type `none`** |

> Type `none` at the last three. Pressing Enter accepts the defaults, which put a config backup and the package cache on
> the boot partition.

### Turn on the community repo

Alpine has two main package repos. **main** is the core system and is supported for about 2 years per release.
**community** holds a lot more software and is supported only until the next Alpine release (about 6 months).
This project needs community: `libgpiod` (GPIO tools such as `gpioset`) and `i2c-tools` (`i2cset`, `i2cdetect`) are there,
along with plenty of other hardware tools. Node.js is in main.

Pressing `c` at the mirror step turns it on, but it's easy to miss. Run this anyway: it does nothing if community is already on.

```sh
sed -i 's|^#\(.*/community\)$|\1|' /etc/apk/repositories
cat /etc/apk/repositories
apk update
```

You should see two `http://` lines with no `#` in front, one ending in `/main` and one ending in `/community`.
(As `administrator` after the reboot, put `doas` in front of `sed` and `apk`.)

Because community is supported only until the next release, plan to move to each new Alpine release about twice a
year (see the Alpine wiki page "Upgrading Alpine Linux to a new release branch").

### Check `doas`

Check that the user can get root (it should be in `wheel`, with `doas` allowed):

```sh
id administrator
cat /etc/doas.conf /etc/doas.d/*.conf 2>/dev/null
```

You want `wheel` in the first output and a `permit … :wheel` line in the second. If not:

```sh
apk add doas
adduser administrator wheel
echo 'permit persist :wheel' > /etc/doas.d/wheel.conf
```

## 3. Make the root partition

The free space after the 1 GB boot partition becomes a 12 GB ext4 partition, leaving the rest unallocated.

```sh
apk add e2fsprogs sfdisk partx
echo 'size=12G, type=83' | sfdisk --no-reread --append /dev/mmcblk0
partx -a /dev/mmcblk0
sfdisk -l /dev/mmcblk0
ls -l /dev/mmcblk0p2
```

- "Re-reading the partition table failed: Resource busy" is expected; `partx -a` makes the kernel see the new partition.
- `sfdisk -l` should show `mmcblk0p2` starting right after p1 at about 12 GB, type `83 Linux`.
- Use `sfdisk`, not `fdisk`: BusyBox `fdisk` works in cylinders by default and can put the partition in the wrong place.

```sh
mkfs.ext4 -L alpine-root /dev/mmcblk0p2
```

## 4. Install to the card

Mount the root partition at `/mnt` and the boot partition at `/mnt/boot`, then install:

```sh
mount /dev/mmcblk0p2 /mnt
mount -o remount,rw /media/mmcblk0p1
mkdir -p /mnt/boot
mount /dev/mmcblk0p1 /mnt/boot
setup-disk -m sys /mnt
```

This takes several minutes. If it asks to erase anything, answer **no** and check what it's pointing at.

**Check before rebooting:**

```sh
find /mnt/boot -maxdepth 2 \( -name 'vmlinuz*' -o -name 'initramfs*' \) -exec ls -l {} \;
cat /mnt/boot/cmdline.txt
cat /mnt/etc/fstab
ls /mnt/etc/wpa_supplicant/
df -h /mnt/boot
```

All of these must be true:

- `setup-disk` finished with **no `ERROR` lines**.
- A recent `vmlinuz-rpi` and `initramfs-rpi` exist, both non-zero size.
- `cmdline.txt` starts with `root=UUID=…` and mentions `ext4`.
- `fstab` has `/` (ext4, the same UUID) and `/boot` (vfat).
- `wpa_supplicant.conf` is listed, so Wi-Fi comes back after the reboot.
- The boot partition still has hundreds of MB free.

If anything is missing, **don't reboot**: fix it first, because a bad boot means pulling the card.

## 5. Reboot into the installed system

```sh
reboot
```

Wait about 3 minutes, then on Windows:

```powershell
ssh-keygen -R <pi-ip>
ssh administrator@<pi-ip>
```

Check that it's the permanent install and that `doas` works:

```sh
df -h /
doas whoami
doas apk update && doas apk upgrade
```

`/` should be `/dev/mmcblk0p2` (about 12 GB), and `doas whoami` should print `root`.

## 6. Harden SSH

Password login stays on, so any Windows PC's built-in `ssh` works. Root login is off.
**Never forward port 22 on the router.**

```sh
doas sh -c 'cat > /etc/ssh/sshd_config.d/10-local.conf <<EOF
PermitRootLogin no
PasswordAuthentication yes
MaxAuthTries 3
LoginGraceTime 30
EOF'
doas sshd -t && doas rc-service sshd restart
```

Keep your current session open and test a **new** `ssh administrator@<pi-ip>` login before closing it.

Optional, once everything works: delete `wpa_supplicant.conf` and `headless.apkovl.tar.gz` from `/boot`. The installed
system keeps its own Wi-Fi config in `/etc/wpa_supplicant/`, and the copy on the boot partition holds your Wi-Fi password
in plain text. Keeping them lets you use the rescue route below.

---

## Troubleshooting

**`apk add libgpiod` (or `i2c-tools`) says the package doesn't exist.** The community repo is off (the `c` at the mirror
step was missed). Turn it on:

```sh
doas sed -i 's|^#\(.*/community\)$|\1|' /etc/apk/repositories
doas apk update
```

**The Pi never shows up on the network.** Usually the Wi-Fi dongle's firmware. Plug the dongle into a Linux machine and run
`lsusb` to identify the chipset. To get in without Wi-Fi, use USB-gadget mode: add `dtoverlay=dwc2,dr_mode=peripheral`
to `usercfg.txt` on the boot partition, connect the Pi's **USB** port (not PWR) to the PC with a data cable, set the PC's
new USB network adapter to `10.42.0.1`, and run `ssh root@10.42.0.2`.

**The installed system won't boot.** Put the card in a PC, remove the `root=UUID=…` part from `cmdline.txt` on the boot
partition, and boot again. With the bootstrap files still in place, you're back in the bootstrap (step 1) and can mount
p2 to repair it.

**"No space left on device" during `setup-disk`.** The boot partition is too small (a card made with the `.img.gz`).
Rebuild the card from the tarball with the 1 GB partition.

**"REMOTE HOST IDENTIFICATION HAS CHANGED".** Expected after the first boot and after step 5, because the host keys change.
Run `ssh-keygen -R <pi-ip>` and reconnect. If it appears any other time, find out why before you continue.
