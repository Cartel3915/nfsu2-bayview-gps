# Data

## districts.json (CC BY-SA 3.0)

This is a 20 m grid of Bayview's 13 neighbourhoods and their districts, in game world metres.

The borders were traced from the Bayview map on the NFS Wiki: https://nfs.fandom.com/wiki/Map:Bayview. That map is by NFS Wiki contributors and is licensed under CC BY-SA 3.0, so this file is shared under the same license.

The tracing scripts are in `tools/areas/`.

## not-roads.json (MIT)

This lists the keys (`region:index`) of route pieces in `RoutesFreeRoam.bin` that aren't drivable roads, such as AI script paths and rail. `tools/build.py` skips them.

No EA game data is stored in this repository.
