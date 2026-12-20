# PiGarageDoorOpener

## Initial PI Setup
The Pi runs **Alpine Linux** (armhf, sys install). Build the SD card and install the OS with the guides in
[docs/pi-setup/](docs/pi-setup/README.md) (Windows or Linux card prep, headless, no screen needed).

Then prepare it for the garage server (Node, libgpiod, i2c-tools, I2C on, device permissions, the `garage` user):

```sh
scp Tools/setup_alpine.sh administrator@<pi-ip>:
ssh administrator@<pi-ip>
doas sh setup_alpine.sh
```

Reboot if it asks, then run it again: it's safe to repeat and should finish with no warnings.
The old `Tools/setup_pi.sh` is for Raspbian only.

## Build Startup
1) install npm and latest node LTS
2) install typscript compiler: npm install -g typescript
2) install expo-cli: npm install -g expo-cli
3) client development run: `cd Client` then `npm run android`
4) server development run: `cd Server` then `npm run dev`

## Package server and push to pi
1) `cd Server` `rsync -r username@xxx.xxx.xxx.xxx:/path/on/server`
2) ssh into your server and run `npm run start` in the server target directory.

Note: the Pi no longer serves the Expo web build. Security and setup docs are being rewritten.

## Important Documentation
Express JS Server: http://expressjs.com
React Native: https://reactnative.dev
Expo React Native CLI: https://expo.dev
rpio: https://github.com/jperkin/node-rpio
