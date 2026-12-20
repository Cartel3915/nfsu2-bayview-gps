# Changelog

All releases of Bayview GPS, newest first. Each version lists the commit it was built from,
so a GitHub release can point at it.

## v0.18.0 (2026-12-20, commit 95d5afe)
- With a GPS route, the exit panels show only the way your route goes.
- Exit panels hug the arrows: hidden arrows take no space.
- The blue turn banner sits above the map instead of covering it.
- Version label ("Bayview GPS v0.18.0") above the map.

## v0.17.5 (2026-12-20, commit 852f899)
- Routes no longer jump from a street onto the highway right above it (e.g. x -173 y 88).
- Short U-turn links between highway lanes count as highway level.
- A parked car's heading is used to pick the start road.

## v0.17.4 (2026-12-20, commit 9912e74)
- Exit suggestions only look ahead of the car (about a 50° beam, up to 1 km).
- No more flicker at complex junctions: a new split must be seen 3 times in a row before it replaces the shown one.
- Labels read "Exit on the left", "Straight ahead", "Exit on the right", with the area name below.
- Wider top panel; long names wrap instead of being cut off.

## v0.17.3 (2026-12-20, commit d330459)
- Freeway lanes that the game files as city streets now count as highway level (e.g. x 530 y 177).

## v0.17.2 (2026-12-20, commit 1eee227)
- Smarter exit names: each way is named by the first new area it enters within 1.5 km, plus "Highway" when it climbs onto one.
- If every way gets the same name, only the arrows are shown.

## v0.17.1 (2026-12-20, commit 3e315a4)
- Exit panel no longer uses the highway above you when you're on the road below.
- A road running right under a highway is no longer treated as a ramp.
- Coordinates are shown by default (until the first stable release).

## v0.17.0 (2026-12-20, commit cfa7fc2)
- Exit panel can show at the top centre of the screen (map, top, or both), with an opacity setting.

## v0.16.1 (2026-12-20, commit be2a413)
- Mega Low Shop shown as a performance shop (blue wrench).

## v0.16.0 (2026-12-20, commit baa90e5)
- Highways and ramps detected from the game's own map.
- Ramp highlight and a left / ahead / right exit panel, only on highways, bridges and ramps.
- New shop icons in game colours: wrench, brush, bulb, car, house (garage), dollar (car lot).
- Labels under every map icon, closest first, without overlaps.

## v0.15.1 (2026-12-20, commit 72472a6)
- Route stays on your level (no lane changes between a bridge and the road under it).
- Route is bright cyan; the ramp highlight is white.

## v0.15.0 (2026-12-20, commit 354d5a5)
- Interchange ramp highlight from where the ramp starts to the next split.
- More saturated route colour; other roads fade to 40% while a route or ramp is shown.

## v0.14.1 (2026-12-20, commit 04eb1ad)
- Fix: the widget would not install ("label must be 1–48 characters").

## v0.14.0 (2026-12-20, commit 5d448f3)
- Parking lots, plazas and short-cuts traced from the game map at build time.

## v0.13.0 (2026-12-20, commit ed0972c)
- Shops, garage and race starts on the map; car icon choice.

## v0.12.0 (2026-12-20, commit 449fa17)
- Bug reports: 2-minute drive recording, Alt+B marks, report file to attach to an issue.

## v0.11.0 (2026-12-19, commit 53a082c)
- Elevation: road heights learned while driving; bridges, see-through bridges, route dashed under bridges.

## v0.10.0 (2026-12-19, commit 5214e18)
- Compass and north-up hotkey (Alt+C).

## v0.9.0 (2026-12-19, commit 6623f91)
- Turn-by-turn routing to the GPS target (fastest or shortest), turn banner, time and distance left, U-turn hint.

## v0.8.0 (2026-12-19, commit 32cbb5f)
- First public version: Waze-style map built from your own game files, district and neighbourhood names, speed.

## Known issues
- Stacked roads: the route can still pick the street below or the road above you in some places.
  A navigation rebuild that uses height (Z) is planned.
