# Plum Clock

A bedside clock, sunrise alarm and morning screen for Fire TV (Fire OS 7 and 8), set up from your phone.

## Install on the TV

1. Install **Downloader** from the Amazon Appstore.
2. Go to Settings > My Fire TV > About and press the center button on the device name 7 times. Developer options appears.
3. In Developer options > Install unknown apps, turn on Downloader.
4. In Downloader, enter `github.com/TristanAdams312/plum-clock/releases/latest/download/plum-clock.apk`

The repository must be public for that address to work. To update, repeat step 4. Your settings stay.

## Set it up

Open Plum Clock and scan the code with a phone on the same Wi-Fi.

- **Bus times** need a free key from https://register.developer.obanyc.com/
- **Subway times** need no key.
- **Calendar** needs a public calendar link. On iPhone: Calendar > Calendars > info button > Public Calendar > Share Link.
- **Weather** needs a ZIP code or city.

## How it is put together

- `app/src/main/assets/tv.html`: the TV screen
- `app/src/main/assets/control.html`: the phone page
- `app/src/main/assets/common.js`: alarms, weather, calendar, bus and train times
- `app/src/main/java/app/plumclock/Core.java`: the small web server on the TV that connects the two
- `app/src/main/java/app/plumclock/MainActivity.java`: the Android app around it
- `.github/workflows/build.yml`: builds the app on every push to `main` and posts it under Releases

## Good to know

- Alarms ring only while the app is open on screen and the TV is on.
- Settings, calendar links and keys are stored on the TV, never in this repository.
- The code on the TV contains a secret key. Anyone on your Wi-Fi who has it can change the settings.
- The phone page uses plain HTTP inside your home network.
- The signing key is kept in a draft release called "Signing key". Do not delete or publish it, or updates will stop installing over the old app.

## Credits

Weather by Open-Meteo (CC BY 4.0). Transit data from the MTA. Outfit font (OFL), qrcode-generator (MIT), ical.js (MPL-2.0).
