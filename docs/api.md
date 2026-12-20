# API de données

| Requête | Réponse |
|---|---|
| `GET config` | `{lat, lon, arrays:[{kwc,tilt,az}], inverterW, defaultMode, capabilities:{measure, editLocation, geocode}}` |
| `GET terrain?lat&lon` | grille polaire (`lat0, lon0, r0, g, nr, na, z0, h` en dm relatifs à la maison) ; `202` tant que le relief est généré |
| `GET map?lat&lon` | `{roads:[[classe, largeur, xy]], house, bld:[[hauteur, xy]], veg:[[classe, anneaux…]], water:[[largeur, xy]]}`, mètres locaux (x = est, y = nord) |
| `GET weather?lat&lon&start&end` | séries météo horaires ; `429` si le quota Open-Meteo est atteint |
| `GET power?start&end` | `[{t, p_w, temp_c?}]` ; `404` sans source de mesures |
| `GET geocode?q` | `[{label, lat, lon}]` (web app, géocodeur IGN) |

`start`/`end` : ms UTC. Dans HA, le lieu est celui de la configuration ; les paramètres `lat`/`lon` sont ignorés.
Classes de végétation : 1 conifères, 2 feuillus, 3 mixte, 5 vergers/vignes. Classes de routes : 0 principale … 3 chemin.
