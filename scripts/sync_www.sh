#!/bin/sh
# Copie l'interface et le cœur dans l'intégration HA (HACS ne livre que custom_components/<domaine>/).
set -e
cd "$(dirname "$0")/.."
W=custom_components/solar_weather_3d/www
mkdir -p "$W/core"
cp app/index.html app/api.js "$W/"
cp core/*.js "$W/core/"
cp terrain/generate.py custom_components/solar_weather_3d/terrain_gen.py
