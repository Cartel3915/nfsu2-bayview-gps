# Area tracing (maintainers only)

These scripts made `data/districts.json` from the NFS Wiki Bayview map image (8000 px).

1. `align.py <map.png>` finds the scale and offset between the map image and the world. The result is 0.188 px/m with an offset of (30, -3) at 1000 px.
2. `regions.py <map.png>` finds the dashed borders, closes the gaps and fills each area.
3. `grid.py` turns the regions into the 20 m world grid.

They expect a `build/roads.json` and an `areas/` work folder, so adjust the paths before you run them.
