# Modèle et étalonnage

P = kWc · POA/1000 · rendement (0,82) · (1 − 0,0035 · (Tcell − 25)), Tcell = Tair + 0,03 · POA, puis écrêtage à la puissance de l'onduleur.
Direct annulé sous l'horizon (transition douce ±1,5°). Albédo 0,2 (0,6 avec neige).

## Validation

Un lieu connu sert d'étalon : simuler son installation réelle (kWc, inclinaison, azimut, écrêtage) sur plusieurs mois de météo Open-Meteo doit retrouver la production mesurée à quelques pour cent. `core/fit.js` fait l'ajustement inclinaison / azimut / décalage horaire ; la web app permet de comparer courbe mesurée et simulée jour par jour.

## Pièges connus

- **Ombre du matin en hiver** : le relief IGN seul ne la voit pas ; les bâtiments et arbres proches (BD TOPO) sont pris en compte dans `horizon.js` (arbres supposés de 12 m).
- **Écrêtage** : à modéliser, sinon l'ajustement d'orientation est biaisé vers l'est et les faibles inclinaisons.
- **Horodatage des capteurs** : certains onduleurs gardent une horloge hors UTC ; `fit.js` détecte un décalage d'une heure.
- **Température d'onduleur ≠ température de l'air** (15–30 °C de plus au soleil).
- **Open-Meteo** : quota quotidien partagé ; d'où le cache. **IGN altimétrie** : 1 requête/s, ≤ 200 points par GET.
- **Convention d'azimut PVGIS** : 0 = sud, −90 = est (SE 130° compas = −50).
