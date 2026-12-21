# Étalonnage sur une installation réelle

Outils (Node, aucune dépendance) :

- `scripts/calibrate-daily.mjs <daily.json> --lat --lon [--terrain --map --tilt --az]` : compare les moyennes journalières mesurées (un canal) au modèle sur toute la période, par saison, puis classe une grille inclinaison/azimut.
- `scripts/compare-day.mjs <hourly.json> --lat --lon …` : profil horaire mesuré contre simulé (avec et sans masque d'horizon).
- `core/fit.js` : ajustement inclinaison / azimut / décalage horaire.

Les mesures viennent des statistiques horaires ou journalières du recorder (`recorder/statistics_during_period`, moyenne de puissance par canal). Convention : `t` = début d'heure UTC, comparé à la météo Open-Meteo ramenée en début d'heure et évaluée à mi-heure.

## Résultats sur l'installation de référence (4 canaux de 0,4 kWc, écrêtage 365 W par canal)

Hypothèse de départ : 45° d'inclinaison, 130° d'azimut (plan déclaré dans Forecast.Solar). Valeur retenue ensuite : azimut compas **143,75°** (−36,25° en convention Forecast.Solar : 0 = sud, est négatif), cohérent avec l'axe long de l'empreinte du bâtiment (≈ 141°) ; inclinaison entre 40° et 50°, non discriminée par ces données.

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

## Azimut 143,75° : ce que disent les mesures

Mesuré / modèle par heure UTC (moyenne des journées claires des 15 et 16 décembre, 45°, 0,4 kWc par canal, rendement 0,82) :

| Heure UTC | 8 | 9 | 10 | 11 | 12 | 13 | 14 |
|---|---|---|---|---|---|---|---|
| Rapport | 0,27 | 0,87 | 1,29 | 1,35 | 1,29 | 1,07 | 1,22 |
| Soleil (élév. / azimut) | 9° / 139° | 15° / 151° | 19° / 165° | 21° / 180° | 19° / 194° | 16° / 208° | 10° / 221° |

- **Ombre du matin** : la production est à 27 % du modèle à 8 h et 87 % à 9 h. Le masque calculé (relief + BD TOPO) donne 5–6° à 140–150° : l'obstacle responsable, au sud-est entre 140° et 150° d'azimut et vers 12–17° de hauteur, n'est pas dans la BD TOPO. Le masque calculé donne 17–30° vers 120–130° seulement.
- **Puissance** : de 10 h à 12 h, le modèle est ~30 % sous la mesure quelle que soit l'inclinaison de 40° à 50°. En été, avec 0,4 kWc par canal, il est ~17–21 % sous la mesure ; avec 0,5 kWc par canal, l'été est juste (+4 % / −1 %) mais décembre est surestimé (+39 à +43 %), car l'ombre du matin et les jours couverts ne sont pas modélisés. Les modules sont des Longi Solar 400 Wc Full Black (confirmé) : la puissance nominale n'explique donc pas l'écart.

## Limites

- Deux journées claires seulement : inclinaison et azimut sont partiellement dégénérés ; des journées claires de mars et de septembre sépareraient les deux.
- L'ombre du matin (production à 8 h UTC nettement sous le modèle) reste non expliquée par le masque calculé (relief et obstacles BD TOPO).
- Le biais d'été (−19 %) demande des profils horaires de journées écrêtées : le modèle sous-estime les épaules de la courbe, ce qui peut venir du rendement ou de la puissance crête réelle des modules.
- Valider l'horodatage : le décalage d'une heure n'est pas nécessaire avec les statistiques HA alignées en UTC.

## Rendement et calibration enregistrée

- Rendement global par défaut : 0,90 (micro-onduleur APsystems DS3-L à environ 96 %, MPPT par panneau, câblage, salissure, tolérance des modules). L'ancienne valeur 0,82 sous-estimait l'installation d'environ 10 %.
- `scale` : facteur appliqué à la puissance continue avant écrêtage, il absorbe le reste (rayonnement Open-Meteo, ciel clair simplifié).
- `obstacles` : secteurs d'azimut (compas) où l'horizon est relevé en plus du relief et de la BD TOPO.
- Auto-calibration (`core/autocal.js`) : sur les heures de ciel clair non écrêtées, `scale` est le 75e centile du rapport mesuré / modèle sans masque. Les heures nettement sous ce rapport donnent une borne basse d'horizon, les heures normales une borne haute, par pas de 5° d'azimut. Les secteurs dépassant le relief de base de plus de 1,5° deviennent des obstacles `auto`. Il faut des mesures horaires et plusieurs semaines de ciel clair ; le résultat est à vérifier avant l'enregistrement.

## Essai de l'auto-calibration sur des mesures réelles (5 journées claires)

Sur 5 journées claires (juin, août, septembre, octobre, décembre ; somme des 4 voies, rendement 0,90) : 50 heures utilisables, 7 ombrées. Résultat : `scale` ≈ 1,25 et un obstacle au sud-est (135–140°, environ 12°), cohérent avec l'ombre du matin observée à la main (140–150°, 12–17°). Les secteurs du soir (255–300°) ne sont encadrés que par une borne basse : ils sont à confirmer avec davantage de journées avant de les enregistrer. Une estimation à intervalle large (> 8°) est ramenée à la borne basse + 1°.

## Import d'un export APsystems (énergie horaire)

Format accepté : `date;heure;datetime;energie_kWh` (séparateur `;`, virgule décimale, heure légale française de début d'heure).
L'énergie d'une heure en kWh vaut la puissance moyenne de cette heure : `p_w = kWh × 1000`.

- **Web app** : `POWER_CSV=/chemin/export.csv` (plusieurs fichiers séparés par des virgules, ou un dossier de `*.csv`). Les fichiers au format `t,P[,temp_c]` restent acceptés.
- **Intégration HA** : déposer les fichiers dans `<config>/solar_weather_3d/import/`. Ils sont prioritaires sur les statistiques de HA pour les heures qu'ils couvrent.

L'export couvre toute la durée de vie de l'installation, sans les trous de capteur ni l'arrondi des statistiques. La résolution reste horaire ; l'historique fin à 5 min du capteur (rétention du recorder) s'y ajoute pour les derniers jours.

### Export à 5 minutes

Format `datetime;puissance_W;energie_kWh` (heure légale française, un point par mise à jour de l'ECU) : même emplacement que ci-dessus.
- La puissance est lue point par point ; une valeur n'est valable que 1,5 × l'intervalle médian du fichier. Un silence plus long est un trou : le pas de 5 min correspondant est écarté, jamais interpolé.
- Le fichier fournit à la fois les moyennes horaires (courbe « Mesurée ») et les pas de 5 min de l'auto-calibration, sur toute la période couverte.
- Le recalage horaire mensuel s'applique comme pour l'export horaire.
