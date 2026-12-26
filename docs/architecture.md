# Architecture

```
core/            modèle solaire en JS pur (aucune dépendance à Home Assistant)
  solar.js       position du soleil, ciel clair (Meinel), Erbs, plan incliné, production
  horizon.js     masque d'horizon : relief (grille polaire) + obstacles (bâtiments, végétation)
  weather.js     client Open-Meteo (rayonnement satellite, cache mensuel, reprise sur 429), mappeur NASA POWER
  project.js     séries simulées, bilans mensuels/annuels, comparaison de configurations
  inversion.js   puissance mesurée → indice de clarté → couvert nuageux (garde-fous)
  fit.js         ajustement inclinaison / azimut / décalage horaire
terrain/         générateurs IGN (relief polaire, plan BD TOPO, empreinte de la maison)
app/             interface (three.js r128, ES modules) ; api.js = adaptateur de données
webapp/          serveur Node sans dépendance + Dockerfile
custom_components/solar_weather_3d/   intégration HA (config flow, vues HTTP, panneau)
```

Le cœur ne connaît jamais Home Assistant. Contrats d'entrée :
`[{t, p_w, temp_c?}]` (mesures) et `[{t, ghi, dni, dhi, cloud_low, cloud_mid, cloud_high, temp, precip, snow}]` (météo), `t` en ms UTC, début d'heure.

L'interface ne parle qu'à l'API décrite dans [api.md](api.md), servie à l'identique par la web app (Node) et par l'intégration (Python/aiohttp). Dans HA, `panel.js` charge l'interface dans une iframe et lui transmet le jeton d'accès par `postMessage`.

## Cache

- Météo : un fichier par mois et par lieu ; mois terminés conservés indéfiniment, mois courant 3 h. Sur un 429 « quota quotidien », le cache périmé est servi.
- Relief et plan : un dossier par lieu (web app) ou `config/solar_weather_3d/` (HA).
