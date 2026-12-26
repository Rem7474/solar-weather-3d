# API de données

| Requête | Réponse |
|---|---|
| `GET config` | `{lat, lon, arrays:[{kwc,tilt,az}], inverterW, defaultMode, capabilities:{measure, editLocation, geocode}}` |
| `GET terrain?lat&lon` | grille polaire (`lat0, lon0, r0, g, nr, na, z0, h` en dm relatifs à la maison) ; `202` tant que le relief est généré |
| `GET map?lat&lon` | `{roads:[[classe, largeur, xy]], house, bld:[[hauteur, xy]], veg:[[classe, anneaux…]], water:[[largeur, xy]]}`, mètres locaux (x = est, y = nord) |
| `GET weather?lat&lon&start&end` | séries météo horaires ; `429` si le quota Open-Meteo est atteint |
| `GET power?start&end` | `[{t, p_w, temp_c?}]` ; `404` sans source de mesures |
| `GET calibration?lat&lon` | `{obstacles:[{az_from,az_to,el,label?}], scale, map?, calibrated_at?}` ; vide par défaut (`obstacles:[]`, `scale:1`) |
| `PUT calibration?lat&lon` | corps JSON de même forme, nettoyé et borné côté serveur (`scale` 0,3–3 ; `el` 0–80° ; `map` `{kb,kd,cells}`, voir `etalonnage.md`) ; renvoie la valeur enregistrée. HA : administrateur uniquement (`403` sinon). Web app : fichier `calibration_<lat>_<lon>.json` dans `DATA_DIR`, corps limité à 64 Ko |
| `GET geocode?q` | `[{label, lat, lon}]` (web app, géocodeur IGN) |

`start`/`end` : ms UTC. Dans HA, le lieu est celui de la configuration ; les paramètres `lat`/`lon` sont ignorés.
Classes de végétation : 1 conifères, 2 feuillus, 3 mixte, 5 vergers/vignes. Classes de routes : 0 principale … 3 chemin.

## Mode temps réel

`GET power_now` → `{ t, p_w, n, of, age_s }` : somme des états courants des capteurs de puissance (`n` capteurs lisibles sur `of`), `age_s` = ancienneté de la dernière mise à jour. L'interface le lit toutes les 30 s ; au-delà de 15 min sans mise à jour du capteur, la mesure est ignorée.
