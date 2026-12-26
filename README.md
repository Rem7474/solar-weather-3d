# Météo solaire 3D

Rejeu 3D « low poly » de la météo et de l'ensoleillement réels d'une maison, à partir de la production des panneaux solaires et de la météo historique (Open-Meteo, rayonnement mesuré par satellite). Permet aussi de simuler d'autres orientations et inclinaisons.

- **Mode Mesure** : rejoue une journée passée avec la production réelle (courbe mesurée contre simulée).
- **Mode Projet** : estime la production d'une installation sans capteur (lieu, inclinaison, azimut, kWc), avec bilan mensuel et annuel sur une année de météo réelle.

Deux enveloppes, un seul cœur (`core/`) :

| Enveloppe | Dossier | Usage |
|---|---|---|
| Intégration Home Assistant (HACS) + panneau | `custom_components/solar_weather_3d/` | Mode Mesure via les statistiques du recorder, sans jeton |
| Web app (Docker) | `webapp/` | Mode Projet pour n'importe quelle adresse en France ; Mesure via CSV ou API Home Assistant |

Obstacles et facteur de production : l'interface permet de saisir des obstacles (secteur d'azimut et hauteur), de calibrer le modèle sur les mesures (écart par mois affiché avant enregistrement), puis de garder le résultat pour les simulations suivantes (voir `docs/etalonnage.md`).

Relief et plan (France) : IGN RGE ALTI et BD TOPO, générés au premier affichage puis mis en cache. Hors de France : mode Projet sans relief ni plan (horizon plat).

## Installation

**HACS** : ajouter ce dépôt comme dépôt personnalisé (catégorie *Intégration*), installer, redémarrer, puis *Paramètres → Appareils et services → Ajouter → Météo solaire 3D*. Choisir les capteurs de puissance (W), éventuellement de température, le lieu (par défaut la zone maison), la puissance crête, l'inclinaison, l'azimut et la puissance de l'onduleur (écrêtage). Le panneau « Météo solaire » apparaît dans la barre latérale. Le premier affichage génère le relief et le plan (environ 2 minutes : l'IGN limite à 1 requête par seconde).

**Docker** : voir `webapp/docker-compose.yml`, puis `docker compose -f webapp/docker-compose.yml up -d`. Sans Docker : `npm start` (Node ≥ 22, Python 3).

## Conventions

Azimut en compas (0 = nord, 90 = est, 180 = sud). Temps en UTC (`t` = début de l'heure ; le modèle est évalué à mi-heure). Interface en français.

## Développement

`npm test` (Node `node:test` + `unittest` Python). Après toute modification de `app/`, `core/` ou `terrain/`, lancer `scripts/sync_www.sh` : l'intégration HA embarque une copie (un test vérifie la synchronisation).

Détails : [architecture](docs/architecture.md) · [API](docs/api.md) · [modèle et étalonnage](docs/modele.md).

Aucun appel à un CDN ni à une police externe : three.js est embarqué (`app/vendor`), l’interface fonctionne hors ligne (hors météo et IGN).

Licence MIT. Aucune donnée personnelle dans le dépôt : relief, plan et météo sont générés et mis en cache à l'exécution.
