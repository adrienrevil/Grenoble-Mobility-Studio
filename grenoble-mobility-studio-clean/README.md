# Grenoble Mobility Studio

Interactive multimodal route exploration for Grenoble and its surrounding communes.

![Grenoble Mobility Studio](docs/cover.png)

## Features

- Walking, cycling and driving routes
- Fastest, shortest and major-road-averse route comparisons
- Interactive map, place search and route overlays
- Street lists, GeoJSON export and shareable links
- Local route history and offline network view

## Technology

Python · A* · JavaScript · Leaflet · OpenStreetMap

The bundled study network contains 156,161 nodes. Routing uses mode-specific graphs and estimated speeds.

## Data and limitations

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The derived database is licensed under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The study area covers Grenoble and parts of neighbouring communes.

Travel times are estimates. Traffic, elevation and all turn restrictions are not modeled. The major-road penalty is a proxy for route preference. This educational application is not intended for real-world navigation.

Code is MIT licensed. Leaflet is distributed under its separate license in `web/vendor/LEAFLET-LICENSE`.
