# Bayview GPS widget for NFSU2 web

A Waze-style GPS map widget for [Need for Speed: Underground 2 on the web](https://nfsu2.xyz). It shows:

- the road map around your car, with highways, main roads and side streets
- your car and the GPS target
- the district and neighbourhood you're in (for example, "City Core / El Norte")
- your speed
- shops, your garage and race starts, read from the game's own markers
- a route to your GPS target (fastest or shortest), with the next turn, the time left and the distance left

It also has bridges that stand out (heights are learned while you drive), a see-through bridge when you drive under one, a route drawn under bridges, a compass, night and day themes, a 3D tilt, auto-zoom by speed, and look-ahead.

It only uses the game's own widget feeds for **your** car. It doesn't show other players and doesn't hack game memory, so it follows the [site rules](https://nfsu2.xyz/llms.txt).

## Project status

**Current version: v0.18.0 (alpha).** See [CHANGELOG.md](CHANGELOG.md) for every version.

Branches: `main` holds the latest stable code. `testing` is where alpha and beta builds land first.

### Done
- Road map: highways, main roads, side streets, parking lots, plazas and short-cuts
- District and neighbourhood names
- Turn-by-turn route to the GPS target (fastest or shortest), with time and distance left
- Elevation: bridges, see-through bridges, heights learned while driving
- Exit panel on highways (left / ahead / right with area names), on the map or at the top of the screen
- Interchange ramp highlight
- Shops, garage and race starts with icons and labels
- Compass, night and day themes, 3D tilt, auto-zoom, look-ahead
- Bug reports (Alt+B marks and a report file)

### Known bugs
- **Stacked roads:** the route sometimes uses the road above or below you instead of the one you're on. A navigation rebuild that uses height (Z) is planned.
- **Raised city roads** (bridges that aren't highways) can show at ground level, so streets that pass under them look connected.
- **Heights are learned by driving:** before you've driven a road, its level is a guess.
- **Missing roads:** a few real roads have no game route data (for example under the overpass at x -107 y -78).
- **Exit names** are area names, not the real sign text, and the area sign symbols aren't shown yet.
- **Race types** (sprint, circuit, drift...) are guessed from event numbers.
- **Build scripts** haven't been tested on a local PC game install yet.
- **Coordinates** are shown by default while testing (this will be switched off for the stable release).

### Planned
- Navigation rebuild with height (Z) for matching and routing
- Area sign symbols next to exit names
- Update notice (version and a link to the releases page)

Want to help? Check the [issues](../../issues) or open a new one.

## Install (players)

The game's road data belongs to EA, so it isn't included here. You build the widget once on your computer, and the script reads the roads from the game files.

1. Install [Python 3](https://www.python.org/downloads/).
2. Download this repo (green **Code** button, then **Download ZIP**) and unzip it.
3. In that folder, run:
   ```
   python tools/build.py
   ```
   This downloads the road files from nfsu2.xyz. If you have the PC game installed, you can use your own copy instead:
   ```
   python tools/build.py --game "C:/Games/NFSU2"
   ```
4. In the game, open **Widgets** and add `dist/bayview-gps-widget.zip`.

## Hotkeys

| Keys | Action |
|---|---|
| Alt+Z / Alt+Shift+Z | Zoom in / out |
| Alt+M | Show or hide the map |
| Alt+C | Switch heading up / north up |
| Alt+B | Mark a bug here (saves a screenshot) |
| Alt+N / Alt+Shift+N | Next / previous area (area survey) |

## Report a bug

The widget keeps the last 2 minutes of your drive (position, speed, route, frame time), and nothing leaves your computer unless you save it.

1. When something looks wrong, press **Alt+B**.
2. In the widget settings, open **Bug reports** and click **Save report**.
3. [Open an issue](../../issues/new?template=bug_report.md) and attach the file.

## Repository layout

- `widget/` holds the widget code (HTML, CSS, JS, manifest).
- `tools/extract_routes.py` reads `RoutesFreeRoam.bin` road lanes.
- `tools/extract_places.py` reads shop and race-start markers (`TrackPosMarkers*.bin`, `Paths<event>.bin`).
- `tools/extract_lots.py` reads the game's map texture: parking lots, plazas and short-cuts, and which roads are highways and ramps (drawn white) (`TEXPACKS/detailed.pak`, `TRACKS/TRACKMAP4000`). Only the parts it needs are downloaded. Use `--no-lots` to skip.
- `tools/build.py` builds `roads.json` and the ZIP.
- `data/not-roads.json` lists route pieces that aren't real roads (AI scripts, rail).
- `data/districts.json` is the neighbourhood map (see [data/README.md](data/README.md)).
- `tools/areas/` holds the scripts used to trace `districts.json`.

## Credits

- The route file format comes from [OpenUG2](https://github.com/whoismept/OpenUG2) (MIT).
- The texture pack format comes from nfsu2-web `tools/texpacks.py`. The detailed map texture is JeansBig's "Detailed Map" mod; it is read at build time and never stored here.
- The web game is [nfsu2-web](https://github.com/roman01la/nfsu2-web) (MIT).
- The area borders were traced from the [Bayview map on the NFS Wiki](https://nfs.fandom.com/wiki/Map:Bayview) (CC BY-SA).

Need for Speed and NFSU2 are trademarks of Electronic Arts. This is a fan project and isn't affiliated with EA.

## License

The code is under the [MIT](LICENSE) license. `data/districts.json` is under CC BY-SA 3.0; see [data/README.md](data/README.md).
