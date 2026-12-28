# Roomtiles

A Windows desktop app for [Home Assistant](https://www.home-assistant.io/): your rooms as tiles, live camera video, and quick controls in the tray.

![The Home page: status chips, favorites, cameras and rooms](docs/home.png)

- **Rooms:** taken from your Home Assistant areas, or arranged your own way in the app.
- **Live tiles:** lights, switches, fans, shades, garage doors, locks, thermostats, valves, sensors, scenes and cameras update as they change. An alarm panel shows its state only.
- **Confirmation for risky actions:** unlocking a door, moving a garage door and turning on water each need a second click.
- **Camera pop-up:** when a doorbell rings or a sensor turns on, the camera appears in the corner of the screen without taking the keyboard.
- **Tray icon:** switch your favorites on and off without opening the window.

![The Settings page: rooms, camera pop-ups, startup, updates and connection](docs/settings.png)

![Editing rooms and tiles](docs/rooms.png)

<img src="docs/controls.png" width="420" alt="Thermostat controls"> <img src="docs/popup.png" width="400" alt="The camera pop-up">

This is an early release. It has been used with one real Home Assistant, so please [report](https://github.com/Coder999/roomtiles/issues) what does not work with yours.

## Install

1. Download `Roomtiles-Setup-<version>.exe` from the [latest release](https://github.com/Coder999/roomtiles/releases/latest) and run it. It installs for your Windows user only.
2. The installer is not code-signed, so Windows may show "Windows protected your PC". If you trust this download, choose **More info**, then **Run anyway**. Or build it yourself, as described below.
3. Enter the address of your Home Assistant, such as `http://homeassistant.local:8123`, and sign in on its own login page.

Roomtiles updates itself from this repository's releases. It checks at startup and every 6 hours, downloads in the background, and tells you when an update is ready. Choose **Restart to update** in the tray menu, or let it install when you quit. To turn the automatic checks off, use **Settings**. Versions before 0.4.0 need one last manual install.

Roomtiles talks to your Home Assistant, to GitHub for updates, and, for live video, to the STUN servers that your Home Assistant lists, to find a network path. Your password goes only to Home Assistant's login page. Windows encrypts the saved login for your user account.

## Use

- Click a tile's icon to switch it, or the rest of the tile for more controls.
- Click the star in a tile's controls to add it to Favorites and the tray menu. Tiles that need a confirmation stay out of the tray menu.
- Closing the window leaves Roomtiles in the tray. To stop it, right-click the tray icon and choose **Quit**. **Start with Windows** is in the same menu.
- **Settings**, at the bottom of the sidebar and in the tray menu, holds the camera pop-ups, startup, updates and sign-out. Changes are saved at once.
- To rename, reorder, hide, move or add rooms and tiles, open **Settings** and choose **Edit** beside **Rooms and tiles**, or choose **Edit** on a room's page. From your first change, Roomtiles keeps its own layout, so you add new devices to it yourself. You can go back to your Home Assistant areas there too.
- To add a camera pop-up, open **Settings**, choose **Add a pop-up**, then pick a doorbell, button or sensor and a camera. **Test** shows it right away.
- Live video uses WebRTC when Home Assistant offers it for the camera. Otherwise you see Home Assistant's picture stream, which is much slower.

## Customize

The app's own layout is in `%APPDATA%\Roomtiles\config.json`. You need the file only for `as`, which the editor keeps but cannot set. Quit Roomtiles before you edit the file, and add the parts you want beside what is already there:

```json
{
  "rooms": [
    {
      "name": "Kitchen",
      "items": [
        { "id": "light.kitchen", "name": "Ceiling" },
        { "id": "binary_sensor.fridge_power", "name": "Fridge Power", "as": "outage" }
      ]
    }
  ]
}
```

- `rooms` replaces the rooms from your areas. Rooms and tiles appear in the order you write them. `name` is optional. `"hidden": true` hides a room or a tile.
- `as` treats a binary sensor as another device class, such as `door` or `moisture`. `outage` shows "No power" when the sensor is on.

## Build

You need Node.js 22 or newer. The installer must be built on Windows.

```sh
npm ci
npm start
npm test
npm run dist
```

`npm test` opens the app against a small fake Home Assistant (`test/fake-ha.js`), so it needs a display; on a Linux server, use `xvfb-run -a npm test`. Pushing a tag such as `v1.2.3` builds the installer and publishes a release.

## License

[MIT](LICENSE). Icons are from [Material Design Icons](https://pictogrammers.com/library/mdi/) under [their license](ui/icons.LICENSE). Roomtiles is not affiliated with Home Assistant.
