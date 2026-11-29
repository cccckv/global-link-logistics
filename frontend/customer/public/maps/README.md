# Local 1:50m land map

- Dataset: **Natural Earth 1:50m physical vectors — Land**, version **4.1.0** (from `ne_50m_land.VERSION.txt`).
- Official layer: https://www.naturalearthdata.com/downloads/50m-physical-vectors/50m-land/
- Official download: https://naturalearth.s3.amazonaws.com/50m_physical/ne_50m_land.zip
- License: **public domain**. See https://www.naturalearthdata.com/about/terms-of-use/. Made with Natural Earth.
- Source ZIP SHA-256: `0b8e670cf80dce9cbebe2a193bc44ba5602758c22e1fa603980553646d7ff162`.
- Generated SVG SHA-256: `b22a0106b828bf50f9023ce84a5ae469f500100d7e1eba476454b7eafc8ad13a`.

Download the archive from the official link, then run from the repository root with Python 3.10+ (standard library only):

```text
python frontend/customer/scripts/generate-ocean-land.py path/to/ne_50m_land.zip
python frontend/customer/scripts/generate-ocean-land.py path/to/ne_50m_land.zip --check
```

The generator checks the archive hash and version, reads the WGS84 polygon shapefile, and preserves all 1,420 polygon records and 1,422 rings without simplification. It projects to a 720 × 360 equirectangular world: `x = 2 × (longitude + 180)`, `y = 2 × (90 − latitude)`. It rounds projected land vertices to three decimals and writes a byte-stable SVG with no external references. The route model uses these same units. Render each SVG world at its `landOffsets` x-position, with y=0 and the dimensions from `LAND_FRAME`, inside the model's `viewBox`. Ports represent harbor areas, not exact terminals for a booking; natural coastline detail at this scale is not suitable for navigation.
