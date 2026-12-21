# Étalonnage sur une installation réelle

Outils (Node, aucune dépendance) :

- `scripts/calibrate-daily.mjs <daily.json> --lat --lon [--terrain --map --tilt --az]` : compare les moyennes journalières mesurées (un canal) au modèle sur toute la période, par saison, puis classe une grille inclinaison/azimut.
- `scripts/compare-day.mjs <hourly.json> --lat --lon …` : profil horaire mesuré contre simulé (avec et sans masque d'horizon).
- `core/fit.js` : ajustement inclinaison / azimut / décalage horaire.

Les mesures viennent des statistiques horaires ou journalières du recorder (`recorder/statistics_during_period`, moyenne de puissance par canal). Convention : `t` = début d'heure UTC, comparé à la météo Open-Meteo ramenée en début d'heure et évaluée à mi-heure.

## Résultats sur l'installation de référence (4 canaux de 0,4 kWc, écrêtage 365 W par canal)

Hypothèse de départ : 45° d'inclinaison, 130° d'azimut (plan déclaré dans Forecast.Solar).

**Moyennes journalières, 192 jours (30 mai – 20 déc. 2026)**, capteur figé et jours hors ligne exclus :

| Période | r | biais du modèle |
|---|---|---|
| Toute la période | 0,93 | −13 % |
| Été | 0,84 | −19 % |
| Automne | 0,90 | −1 % |
| Décembre | 0,89 | +3 % |

La corrélation journalière est bonne mais ne discrimine pas l'orientation : la grille inclinaison/azimut sur les totaux journaliers n'a pas de minimum net (écarts inférieurs au bruit).

**Profil horaire, journées claires des 15 et 16 décembre** (même méthode, rendement fixe 0,82, sans décalage horaire) :

| Hypothèse | Rapport modèle/mesure | RMSE |
|---|---|---|
| 45° / 130° | 0,83 (journée), 0,69 (10–13 h UTC) | 64 W |
| 45–50° / 180° | 1,01–1,04 | 45 W |
| 60–65° / 160° (heures ≥ 10 h UTC) | 0,92 | 35 W |

Le pic mesuré tombe à 10–11 h UTC, soit environ 45 minutes avant le midi solaire (≈ 11 h 36 UTC), ce qui indique un azimut proche du sud, légèrement à l'est (≈ 160–175°), et non 130°. Ce résultat ne dépend pas de l'inclinaison.

## Limites

- Deux journées d'hiver seulement : inclinaison et azimut sont partiellement dégénérés ; des journées claires de mars et de septembre sépareraient les deux.
- L'ombre du matin (production à 8 h UTC nettement sous le modèle) reste non expliquée par le masque calculé (relief et obstacles BD TOPO).
- Le biais d'été (−19 %) demande des profils horaires de journées écrêtées : le modèle sous-estime les épaules de la courbe, ce qui peut venir du rendement (0,82) ou de la puissance crête réelle des modules.
- Valider l'horodatage : le décalage d'une heure n'est pas nécessaire avec les statistiques HA alignées en UTC.
