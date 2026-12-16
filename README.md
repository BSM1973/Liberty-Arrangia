# ARRANGIA

**Intelligent Virtual Band — Liberty Music Software**

Reconstruction de l’interface d’après les huit captures de référence, en graphite, cuivre et ivoire. Le bandeau de session, le navigateur de styles et les six cartes de musiciens restent communs à tous les écrans. La résolution visuelle de référence est **1728 × 1138 pixels**.

Le dépôt contient l’interface interactive, son modèle d’état, un **moteur de préécoute navigateur** et, depuis **0.3.0**, un **instrument natif AU / VST3 / Standalone**. Batterie, basse, piano, guitare, orgue et soliste sont synthétisés sans échantillons externes. Les moteurs ont été écrits pour ce projet : le code DSP du projet d’origine n’a pas été fourni.

## Utiliser le plugin natif

Le workflow [Native AU VST3 and Standalone](https://github.com/BSM1973/Liberty-Arrangia/actions/workflows/native.yml) produit les archives macOS universelles **Intel + Apple Silicon** et Windows **x64** après les tests du moteur et du processeur. L’archive macOS contient l’Audio Unit, le VST3 et l’application autonome ; celle de Windows contient le VST3 et l’application autonome.

Dans un DAW, charger ARRANGIA sur une piste instrument puis démarrer le transport de l’hôte. Le plugin suit sa position musicale et son tempo ; le moteur C++ continue de fonctionner lorsque l’éditeur est fermé. Dans l’application autonome, choisir le périphérique audio dans les réglages de l’application et utiliser **Lecture**.

Les binaires sont des versions de développement **sans signature de distribution ni notarisation**. Les dossiers d’installation, prérequis, commandes de compilation et périmètre des tests figurent dans [le guide natif](native/README.md).

## Navigateur musical et langue — 0.5.0

Le **français est actif au premier lancement**. Les boutons **FR / EN** restent
visibles dans la navigation. Le choix est mémorisé indépendamment du morceau :
charger une session ou un preset ne change pas la langue. Les noms personnels,
accords et noms des plugins ne sont pas traduits.

Le navigateur commun aux onglets **Styles** et **Sessions** présente dix familles
musicales, les favoris et les sessions personnelles. Recherche sans distinction
d’accents, filtres de tempo, métrique et ambiance, tris par nom, tempo et famille,
nombre de résultats, description et grille d’accords aident à choisir.
Un clic sélectionne un résultat ; **Charger ce style** ou **Charger cette session**
applique le choix. Les flèches parcourent la liste et **Entrée** charge la sélection.
Le navigateur compact de gauche partage la même sélection et les mêmes filtres.

## Ouvrir l’interface

1. Télécharger le dépôt avec **Code → Download ZIP**, puis décompresser l’archive.
2. Ouvrir **`dist/ARRANGIA.html`** dans un navigateur.
3. Cliquer sur **Lecture** dans le bandeau pour entendre l’arrangement. **Stop** arrête la lecture et libère les notes.
4. Régler **Tempo / BPM**, modifier les accords et ajuster les niveaux ou les panoramiques. Le morceau boucle sur les mesures affichées.
5. Enregistrer une session avec **Enregistrer**, ou utiliser les exports JSON et MIDI de **Réglages**.

Le fichier autonome comprend le JavaScript, les styles et les polices. Il fonctionne sans serveur et sans téléchargement de ressources. Les mêmes fichiers sont disponibles dans l’artefact du workflow **UI build and checks**.

## Les huit écrans

| Onglet | Contenu et interactions |
| --- | --- |
| **COMPOSER** | Grille d’accords, édition par mesure, sections, répétition, bibliothèque de progressions et Band Chemistry. |
| **ARRANGER** | Structure jusqu’à 64 mesures, caractère de section, énergie et activation des six musiciens. |
| **GROUPE** | Timbre et pattern par musicien, source, canal MIDI, octave, vélocité, tessiture et réglages de son. |
| **JEU** | Grille de 16 pas éditable, groove, dynamique, précision rythmique et complexité. |
| **STYLES** | Recherche, filtres, favoris et sélection parmi 50 configurations de style. |
| **SESSIONS** | Navigateur de 100 sessions, catégories, notes, favoris et snapshots personnels. |
| **MIXAGE** | Master, largeur, tonalité, effets partagés et paramètres du musicien sélectionné. |
| **RÉGLAGES** | Graine, transposition, voice leading, routage par musicien, export et import de l’état. |

Les **50 styles et 100 sessions sont des données de prévisualisation reconstruites**. Ils reprennent les noms et valeurs visibles dans les références lorsque ceux-ci sont disponibles ; ils ne constituent pas une récupération des banques du projet d’origine.

Les commandes Generate et Variation produisent des patterns déterministes. Freeze conserve les pas du musicien concerné. La préécoute lit ces mêmes pas, suit les accords de chaque mesure et respecte les musiciens activés dans chaque section. La hauteur des pas règle leur vélocité ; les notes des parties mélodiques sont choisies dans l’accord courant. La ligne Harmony est un repère de l’interface ; les accords se modifient dans Song Architect.

La préécoute démarre uniquement après une action sur **Play**. Les vumètres mesurent le signal de sortie. **Band**, **Mute**, **Solo**, le volume et le panoramique agissent sur le son. L’export **Settings → Export MIDI** crée un fichier `.mid` à six pistes pour reprendre les notes dans le séquenceur.

Dans le plugin natif, **External MIDI** envoie les notes du musicien vers la sortie MIDI du plugin et coupe son instrument interne ; **Both / Layer** conserve les deux. Canaux, octave, vélocité et tessiture MIDI s’appliquent à cette sortie. La réception des événements d’un instrument dépend des possibilités de routage du DAW. Dans le navigateur, ces choix restent enregistrés et sont pris en compte par l’export MIDI ; il n’y a pas d’émission MIDI en direct.

Un fichier MIDI de la première session est inclus dans [`examples/ARRANGIA-first-session.mid`](examples/ARRANGIA-first-session.mid).

Le détail du fonctionnement sonore, des changements pendant la lecture et des limites est donné dans [le guide de préécoute](docs/AUDIO.md).

## Sauvegarde et clavier

Dans le navigateur, les réglages et snapshots sont conservés dans le stockage local lorsqu’il est disponible. Dans le plugin natif, chaque instance les enregistre dans l’état du projet DAW, avec sa partition compilée et ses paramètres. L’éditeur restaure cet état à son ouverture et ne lit pas le stockage d’une autre instance. L’export JSON de **Réglages** permet aussi de conserver un fichier transportable, puis de le réimporter. Les exports et imports natifs ouvrent les boîtes de dialogue du système.

- **Tab / Maj + Tab** : parcourir les contrôles.
- **Flèches gauche/droite, Home et End sur la navigation** : changer d’onglet.
- **Entrée dans le champ d’accord** : appliquer l’accord.
- **Entrée ou Espace sur un bouton** : activer la commande.
- **Échap** : fermer le dialogue de sauvegarde.
- **Flèches sur un curseur ou un champ numérique** : ajuster sa valeur.

## Développement

**Node.js 22 ou plus récent** suffit pour la version navigateur. Le build HTML et les tests du modèle ne nécessitent aucune dépendance npm. Le plugin natif utilise aussi CMake, JUCE et un compilateur C++17 ; voir [native/README.md](native/README.md).

```bash
npm run dev
```

Ouvrir ensuite **http://127.0.0.1:4173**. Un autre port peut être choisi avec `npm run dev -- --port 4180`.

```bash
npm test
npm run build
```

Le build vérifie la syntaxe des scripts, incorpore les ressources et écrit deux documents identiques : `dist/ARRANGIA.html` pour l’ouverture directe et `dist/index.html` pour un hébergement statique éventuel. Le workflow UI conserve ces fichiers et ses contrôles dans des artefacts ; le workflow natif construit les plugins séparément. Aucun de ces workflows ne publie de site ou de release.

### Vérification dans un navigateur

Le contrôle avec Playwright ouvre les huit onglets à la résolution de référence, exerce les interactions essentielles et vérifie le document autonome. Il contrôle ensuite les **huit onglets à chacune des trois tailles 1366 × 900, 1024 × 768 et 390 × 844** : débordements, chevauchements, titres et accès aux commandes après défilement. Les captures et le rapport des vérifications réellement terminées sont produits dans `qa/`.

```bash
npm install --no-save --package-lock=false playwright@1.56.1
npx playwright install chromium
npm run test:browser
npm run test:audio
```

Si Chromium est déjà installé, son chemin peut être fourni dans la variable `CHROMIUM_PATH`. Le workflow utilise Chrome fourni par le runner GitHub, sans téléchargement d’un deuxième navigateur. Les tests audio rendent les six instruments en PCM avec le même graphe que la lecture, mesurent le signal et contrôlent les commandes de transport. Ils produisent `qa/audio-report.json` et un extrait stéréo `qa/ARRANGIA-preview.wav`. Ces outils servent à la vérification ; ils ne sont pas nécessaires pour ouvrir ou construire l’interface. Le rapport et les captures sont joints à l’artefact `ARRANGIA-UI-checks` de chaque exécution, y compris en cas d’échec.

## Organisation du code

| Emplacement | Rôle |
| --- | --- |
| `index.html` | Point d’entrée en développement. |
| `src/data.js` | Styles, sessions, musiciens, progressions et valeurs initiales. |
| `src/model.js` | État, validation, persistance, génération et adaptateur moteur. |
| `src/score.js` | Conversion déterministe des accords, mesures et pas en notes datées. |
| `src/midi.js` | Export MIDI type 1 avec six pistes, tempo, canaux et notes terminées. |
| `src/audio.js` | Synthèse, effets, planification audio, préécoute et rendu PCM. |
| `src/native-session.js` | Partition pour le processeur C++, exprimée en temps musicaux. |
| `src/native-host.js` | Pont local JUCE, restauration d’instance, transport et fichiers. |
| `src/i18n.js` | Dictionnaires FR/EN, préférences et libellés sans modification des identifiants. |
| `src/browser.js`, `src/browser.css` | Navigateur partagé : catégories, filtres, favoris, inspection et chargement. |
| `src/plugins.js`, `src/plugins.css` | Choix des instruments natifs, catalogue et diagnostics. |
| `src/controls.js` | Boutons, sélecteurs, champs et curseurs partagés. |
| `src/panels.js` | Panneaux Band, Performance, Mixer et Settings. |
| `src/app.js` | Structure commune, autres écrans et interactions. |
| `src/styles.css`, `src/panels.css` | Mise en page et apparence d’après les références. |
| `assets/` | Polices Inter embarquées et leur licence. |
| `scripts/` | Serveur de développement et construction autonome. |
| `tests/` | Tests du modèle et contrôle facultatif du navigateur. |
| `native/` | Moteur C++, processeur JUCE, éditeur intégré et tests natifs. |
| `CMakeLists.txt` | Compilation des instruments macOS et Windows. |

## Connexion au plugin

### Instruments externes — 0.5.0

Le bouton **Charger un plug-in…**, visible dans la barre du haut et dans chaque
tranche, ouvre le choix des instruments installés. Choisir le musicien, analyser
les plug-ins, sélectionner l’instrument puis cliquer sur **Charger pour…**. Le moteur natif peut héberger un **VST3** par musicien sur Mac et
Windows, et un **Audio Unit** sur Mac. Le signal du plugin rejoint le fader, la
balance, les départs d’effets et le master d’ARRANGIA. Le bouton **Ouvrir l’éditeur**
ouvre l’interface de l’instrument chargé. Un emplacement vide conserve la
synthèse interne ; un plugin absent, en chargement ou contourné reste silencieux.
Le retour à la synthèse se fait explicitement avec **Utiliser l’instrument interne**.

Les états complets des instruments sont sauvegardés dans le projet natif du DAW.
Les exports JSON et les snapshots d’arrangement restent des données musicales
portables et n’embarquent pas ces états binaires. Le navigateur HTML ne charge
pas de plugins natifs. Voir [le guide des instruments externes](docs/EXTERNAL-INSTRUMENTS.md)
pour le chargement, le routage, la sauvegarde et les limites de compatibilité.

L’interface expose `window.Arrangia.store` et `window.Arrangia.connectEngine(adapter)`. Le moteur peut recevoir les commandes de l’UI et renvoyer son état validé, sans dépendance à une technologie de WebView particulière.

Le contrat et l’intégration JUCE sont décrits dans [le guide d’intégration](docs/INTEGRATION.md). Lorsqu’un adaptateur hôte est connecté, la préécoute Web Audio s’arrête. Le bouton affiche **DAW** dans le plugin et reste disponible pour le transport C++ de l’application autonome. Les tests natifs vérifient le véritable processeur sans éditeur ; depuis 0.3.1, ils chargent aussi le bundle VST3 dans un hôte indépendant et ouvrent l’interface dans WKWebView ou WebView2. macOS exécute également `auval` sur l’Audio Unit construit. Ces contrôles ne remplacent pas un essai du projet dans chaque DAW et sur un poste physique.

## Polices

Les fichiers Inter sont distribués sous **SIL Open Font License 1.1**. Le texte de la licence est conservé dans `assets/FONT-LICENSE.txt`.
