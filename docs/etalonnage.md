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
- `map` : correction par position du soleil, calculée par la calibration sur les mesures (`core/sunmap.js`). Elle s'applique à la puissance continue, avant `scale` et l'écrêtage.

## Source du rayonnement

Température, nuages, pluie et neige viennent de l'archive et de la prévision Open-Meteo. Le rayonnement (global, direct, diffus) des heures écoulées vient de l'API satellite d'Open-Meteo (`satellite_radiation_seamless`) ; les heures qu'elle ne couvre pas gardent les valeurs de l'archive ou de la prévision.

Sur l'installation de référence (2026, 45°, avec calibration), l'écart moyen par jour est de 0,51 kWh avec ce rayonnement contre 0,97 kWh avec l'archive seule.

## Calibration sur les mesures

Le modèle sépare la puissance en une part directe (faisceau du soleil) et une part diffuse (ciel et sol). La calibration apprend :

- `kb` et `kd` : un facteur pour chacune des deux parts (bornés à 0,4–1,8), ce qui distingue le temps clair du temps couvert ;
- `cells` : un facteur de la part directe par case de position du soleil, 10° d'azimut × 5° de hauteur (borné à 0–1,6), interpolé entre les cases. Il porte les ombres et les écarts qui reviennent aux mêmes positions du soleil. Une case avec peu de mesures reste proche de 1.

Toutes les heures mesurées servent, quel que soit le ciel. Sont écartées : les heures écrêtées, le soleil sous 3°, les puissances négligeables et les jours à production quasi nulle (neige sur les panneaux, panne).

L'écran de calage affiche par mois l'énergie mesurée et l'énergie simulée avant et après, ainsi que l'écart moyen par jour. La colonne « après » est calculée en validation croisée : la carte appliquée à une semaine est apprise sur les autres. La calibration n'est conservée qu'après « Enregistrer ».

Il faut au moins 100 heures exploitables. La carte ne connaît que les positions du soleil déjà mesurées : les mois sans mesure reçoivent les facteurs `kb` et `kd` seuls pour les positions nouvelles. L'inclinaison et l'azimut restent ceux de la configuration.

## Import d'un export APsystems (énergie horaire)

Format accepté : `date;heure;datetime;energie_kWh` (séparateur `;`, virgule décimale, heure légale française de début d'heure).
L'énergie d'une heure en kWh vaut la puissance moyenne de cette heure : `p_w = kWh × 1000`.

- **Web app** : `POWER_CSV=/chemin/export.csv` (plusieurs fichiers séparés par des virgules, ou un dossier de `*.csv`). Les fichiers au format `t,P[,temp_c]` restent acceptés.
- **Intégration HA** : déposer les fichiers dans `<config>/solar_weather_3d/import/`. Ils sont prioritaires sur les statistiques de HA pour les heures qu'ils couvrent.

L'export couvre toute la durée de vie de l'installation, sans les trous de capteur ni l'arrondi des statistiques. La résolution reste horaire ; l'historique fin à 5 min du capteur (rétention du recorder) s'y ajoute pour les derniers jours.

### Export à 5 minutes

Format `datetime;puissance_W;energie_kWh` (heure légale française, un point par mise à jour de l'ECU) : même emplacement que ci-dessus.
- La puissance est lue point par point ; une valeur n'est valable que 1,5 × l'intervalle médian du fichier. Un silence plus long est un trou : le pas de 5 min correspondant est écarté, jamais interpolé.
- Le fichier fournit à la fois les moyennes horaires (courbe « Mesurée ») et les pas de 5 min de la courbe mesurée, sur toute la période couverte.
- Le recalage horaire mensuel s'applique comme pour l'export horaire.
