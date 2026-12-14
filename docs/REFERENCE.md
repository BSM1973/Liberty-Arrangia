# Référence graphique ARRANGIA

La reconstruction prend pour références les huit captures fournies le 14 décembre 2026, toutes en **1728 × 1138 pixels**. Les légendes anglaises sont conservées pour retrouver ces écrans. La charte utilise un fond graphite, des panneaux anthracite, le cuivre pour les actions et de l’or pour les sélections.

## Écrans

| Capture d’origine | Écran |
| --- | --- |
| 10.06.56 | COMPOSE |
| 10.07.06 | ARRANGE |
| 10.07.15 | BAND |
| 10.07.21 | PERFORMANCE |
| 10.07.28 | STYLES |
| 10.07.36 | PRESETS |
| 10.07.42 | MIXER |
| 10.07.51 | SETTINGS |

## Gabarit de référence

| Zone | Mesure cible à 1728 pixels |
| --- | --- |
| Enveloppe | x = 7 ; largeur = 1704 |
| En-tête | hauteur = 145 |
| Navigation | y = 145 ; hauteur = 60 |
| Espace de travail | y = 222 ; hauteur = 583 |
| Navigateur latéral | x = 35 ; largeur = 298 |
| Panneau principal | x = 350 ; largeur = 1332 |
| Song Architect en Compose | largeur = 1005 |
| Band Chemistry en Compose | largeur = 309 |
| Cartes des musiciens | y = 865 ; six colonnes séparées de 12 |

Le bandeau, les onglets, le navigateur de styles et les musiciens sont rendus une seule fois par un composant commun. Les changements d’onglet conservent leurs positions et leurs réglages. Les contrôles sont de vrais éléments HTML, pas une capture de l’interface utilisée comme fond.

## Couleurs

| Rôle | Couleur |
| --- | --- |
| Fond | `#17191D` |
| Panneaux | `#24272D` |
| Champs | `#1C1F24` |
| Cuivre | `#C88953` |
| Ambre | `#E9AE65` |
| Texte | `#F2EDE5` |
| Texte secondaire | `#A8ACB4` |
| Sélection | `#DDBB79` |
| Activité | `#48BF9A` |

La famille exacte de la police n’est pas identifiable avec certitude à partir des captures seules. Inter est embarquée localement pour que l’interface ne dépende pas du réseau. L’anticrénelage reste dépendant du système et du navigateur.

## Choix de reconstruction

- L’infobulle flottante « Plugin Preview » visible sur Settings appartient à l’environnement de capture et n’est pas reproduite comme élément permanent.
- La piste CLAP contient ses seize pas éditables ; la capture originale n’en montre qu’un.
- Les commandes de session JSON et l’export MIDI sont accessibles après le routage dans Settings.
- Depuis la version 0.2.0, l’emplacement du transport contient Play et Stop, et le tempo est éditable. Le curseur de lecture apparaît uniquement pendant une lecture réelle.
- Les plus petites largeurs réorganisent les colonnes pour conserver l’accès aux commandes.
- Les valeurs des vumètres proviennent du signal réel de la préécoute ou de la télémétrie d’un moteur connecté.

## Limite de cette reconstruction

Les captures et le cahier des charges décrivent l’apparence du produit, mais ne fournissent pas son moteur PluginMaker ni ses banques d’origine. Ce dépôt contient l’interface, son modèle musical, un moteur de préécoute nouvellement écrit et le contrat de connexion à un moteur natif. Les configurations de styles et de sessions ont été recréées. Voir [INTEGRATION.md](INTEGRATION.md).
