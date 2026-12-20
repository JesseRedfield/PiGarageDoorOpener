# Build the SD card on Windows

Prepares an Alpine Linux 3.25.1 SD card for an **original Raspberry Pi Zero** (ARMv6, `armhf`), set up to boot headless:
it joins your Wi-Fi and opens SSH on first boot, with no screen or keyboard.

Windows only makes the **boot partition**. The Pi creates its own Linux root partition later (Windows can't make ext4).
When the card is ready, continue with **[PI-INSTALL.md](PI-INSTALL.md)**.

Layout of the finished card:

| Partition | Size | Type | Made by |
|---|---|---|---|
| p1 `PIBOOT` | 1 GB | FAT32 | Windows (this guide) |
| p2 `alpine-root` | 12 GB | ext4 | the Pi ([PI-INSTALL.md](PI-INSTALL.md)) |
| (free) | the rest | unallocated | leave it: it reduces SD card wear |

> Don't use the `.img.gz` / Raspberry Pi Imager. It makes a 129 MB boot partition, which is too small for a permanent
> ("sys") install and for kernel updates.

Run everything in **PowerShell as Administrator**, in one window. Step 1 downloads into `$HOME\alpine-pi-zero`.
Change the path if you like, but keep the download **out of this repo** (the tarball is about 70 MB).

---

## 1. Download and verify Alpine

These guides were written for **3.25.1**. For a newer release, check https://alpinelinux.org/downloads/
(Raspberry Pi → **armhf**) and change `$ver` and `$branch` below. Everything else stays the same.

```powershell
mkdir "$HOME\alpine-pi-zero" -Force | Out-Null
cd "$HOME\alpine-pi-zero"
$ver    = "3.25.1"
$branch = "v3.25"
$file   = "alpine-rpi-$ver-armhf.tar.gz"
$url    = "https://dl-cdn.alpinelinux.org/alpine/$branch/releases/armhf/$file"

if (-not (Test-Path $file)) { Invoke-WebRequest $url -OutFile $file }
Invoke-WebRequest "$url.sha256" -OutFile "$file.sha256"
(Get-FileHash $file -Algorithm SHA256).Hash -eq ((Get-Content "$file.sha256") -split '\s+')[0]
```

- It downloads the tarball (about 70 MB) only if it isn't already in the folder, and always fetches the checksum.
- The last line must print **`True`**. If it prints `False`, delete the tarball and run the block again.

## 2. Find the SD card

```powershell
Get-Disk | Format-Table Number, FriendlyName, Size, BusType
```

Note the **Number** of the SD card (about 14–16 GB, `BusType` usually `SD` or `USB`).
**If you're not sure which one it is, stop.** The next step erases the disk you pick.

## 3. Wipe the card and make the boot partition

```powershell
diskpart
```

At the `DISKPART>` prompt, replacing `N` with the card's Number:

```
list disk
select disk N
detail disk
clean
convert mbr
create partition primary size=1024
active
format fs=fat32 quick label=PIBOOT
assign letter=P
exit
```

- Check that `detail disk` shows the SD card **before** you type `clean`.
- The label must not be `boot`: a Pi firmware bug stops it loading the kernel from a folder with the same name as the label.
- If Windows pops up "You need to format the disk in drive…", click **Cancel**. That's the empty space the Pi will use.

## 4. Put Alpine on the boot partition

```powershell
tar -xzf $file -C P:\
```

`$file` comes from step 1, so run this in the same PowerShell window (or set it again: `$file = "alpine-rpi-3.25.1-armhf.tar.gz"`).

## 5. Add the headless bootstrap files

These use [alpine-linux-headless-bootstrap](https://github.com/macmpi/alpine-linux-headless-bootstrap) (MIT). It brings up
Wi-Fi and SSH on first boot, for the install only. Nothing from it is kept after the permanent install.

```powershell
Invoke-WebRequest https://github.com/macmpi/alpine-linux-headless-bootstrap/raw/main/headless.apkovl.tar.gz -OutFile P:\headless.apkovl.tar.gz
New-Item P:\opt-out -ItemType File -Force | Out-Null

$ssid = Read-Host "Wi-Fi name (SSID)"
$psk  = [Net.NetworkCredential]::new('', (Read-Host "Wi-Fi password" -AsSecureString)).Password
[IO.File]::WriteAllText("P:\wpa_supplicant.conf", "country=US`nnetwork={`n    ssid=`"$ssid`"`n    psk=`"$psk`"`n}`n")
Remove-Variable psk
```

- `opt-out` turns off the bootstrap's telemetry and version check.
- `wpa_supplicant.conf` is written with **Linux line endings** on purpose. A file saved from Notepad with Windows line endings won't work.
- No `authorized_keys` file: during the bootstrap, root logs in over SSH with **no password**, on your LAN only, until `setup-alpine` sets one.

## 6. Check and eject

```powershell
Get-ChildItem P:\ | Select-Object Name
Get-Content P:\wpa_supplicant.conf | Select-String ssid
Get-PSDrive P
```

You should see `apks`, `boot`, `overlays`, `config.txt`, `cmdline.txt`, `headless.apkovl.tar.gz`, `wpa_supplicant.conf`
and `opt-out`, your SSID, and about **950 MB free**.

**Eject the card** from the system tray before pulling it.

**Next:** [PI-INSTALL.md](PI-INSTALL.md)
