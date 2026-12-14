# ARRANGIA

**Intelligent Virtual Band — Liberty Music Software**

Reconstruction de l’interface d’après les huit captures de référence, en graphite, cuivre et ivoire. Le bandeau de session, le navigateur de styles et les six cartes de musiciens restent communs à tous les écrans. La résolution visuelle de référence est **1728 × 1138 pixels**.

Le dépôt contient l’interface interactive, son modèle d’état et un **moteur de préécoute sonore autonome** : batterie, basse, piano, guitare, orgue et soliste sont synthétisés dans le navigateur, sans échantillons externes. Le moteur de préécoute est nouvellement écrit. Le code DSP et le projet PluginMaker d’origine n’ont pas été fournis ; cette version ne contient pas encore de binaire AU/VST3 ni de transport DAW natif.

## Ouvrir l’interface

1. Télécharger le dépôt avec **Code → Download ZIP**, puis décompresser l’archive.
2. Ouvrir **`dist/ARRANGIA.html`** dans un navigateur.
3. Cliquer sur **Play** dans le bandeau pour entendre l’arrangement. **Stop** arrête la lecture et libère les notes.
4. Régler **Tempo / BPM**, modifier les accords et ajuster les niveaux ou les panoramiques. Le morceau boucle sur les mesures affichées.
5. Enregistrer une session avec **Save**, ou utiliser les exports JSON et MIDI de **Settings**.

Le fichier autonome comprend le JavaScript, les styles et les polices. Il fonctionne sans serveur et sans téléchargement de ressources. Les mêmes fichiers sont disponibles dans l’artefact du workflow **UI build and checks**.

## Les huit écrans

| Onglet | Contenu et interactions |
| --- | --- |
| **COMPOSE** | Grille d’accords, édition par mesure, sections, répétition, bibliothèque de progressions et Band Chemistry. |
| **ARRANGE** | Structure jusqu’à 64 mesures, caractère de section, énergie et activation des six musiciens. |
| **BAND** | Timbre et pattern par musicien, source, canal MIDI, octave, vélocité, tessiture et réglages de son. |
| **PERFORMANCE** | Grille de 16 pas éditable, groove, dynamique, précision rythmique et complexité. |
| **STYLES** | Recherche, filtres, favoris et sélection parmi 50 configurations de style. |
| **PRESETS** | Navigateur de 100 sessions, catégories, notes, favoris et snapshots personnels. |
| **MIXER** | Master, largeur, tonalité, effets partagés et paramètres du musicien sélectionné. |
| **SETTINGS** | Graine, transposition, voice leading, routage par musicien, export et import de l’état. |

Les **50 styles et 100 sessions sont des données de prévisualisation reconstruites**. Ils reprennent les noms et valeurs visibles dans les références lorsque ceux-ci sont disponibles ; ils ne constituent pas une récupération des banques originales PluginMaker.

Les commandes Generate et Variation produisent des patterns déterministes. Freeze conserve les pas du musicien concerné. La préécoute lit ces mêmes pas, suit les accords de chaque mesure et respecte les musiciens activés dans chaque section. La hauteur des pas règle leur vélocité ; les notes des parties mélodiques sont choisies dans l’accord courant. La ligne Harmony est un repère de l’interface ; les accords se modifient dans Song Architect.

La préécoute démarre uniquement après une action sur **Play**. Les vumètres mesurent le signal de sortie. **Band**, **Mute**, **Solo**, le volume et le panoramique agissent sur le son. Une source **External MIDI** coupe l’instrument interne ; le navigateur n’émet pas de MIDI en direct vers un DAW. L’export **Settings → Export MIDI** crée un vrai fichier `.mid` à six pistes pour reprendre les notes dans le séquenceur. **Both / Layer** conserve le son interne et mémorise le choix de routage. Les paramètres nommés MIDI restent réservés au futur raccordement natif.

Un fichier MIDI de la première session est inclus dans [`examples/ARRANGIA-first-session.mid`](examples/ARRANGIA-first-session.mid).

Le détail du fonctionnement sonore, des changements pendant la lecture et des limites est donné dans [le guide de préécoute](docs/AUDIO.md).

## Sauvegarde et clavier

Les réglages et snapshots sont conservés dans le stockage local du navigateur lorsqu’il est disponible. L’export JSON de **Settings** permet de conserver un fichier transportable, puis de le réimporter. Si le navigateur refuse le stockage local, l’interface reste utilisable pendant la session ; un export JSON permet de garder le travail.

- **Tab / Maj + Tab** : parcourir les contrôles.
- **Flèches gauche/droite, Home et End sur la navigation** : changer d’onglet.
- **Entrée dans le champ d’accord** : appliquer l’accord.
- **Entrée ou Espace sur un bouton** : activer la commande.
- **Échap** : fermer le dialogue de sauvegarde.
- **Flèches sur un curseur ou un champ numérique** : ajuster sa valeur.

## Développement

**Node.js 22 ou plus récent** suffit. Le build et les tests du modèle ne nécessitent aucune dépendance npm.

```bash
npm run dev
```

Ouvrir ensuite **http://127.0.0.1:4173**. Un autre port peut être choisi avec `npm run dev -- --port 4180`.

```bash
npm test
npm run build
```

Le build vérifie la syntaxe des scripts, incorpore les ressources et écrit deux documents identiques : `dist/ARRANGIA.html` pour l’ouverture directe et `dist/index.html` pour un hébergement statique éventuel. Le workflow GitHub construit ces fichiers et conserve un artefact ; il ne publie pas de site et ne compile pas de plugin natif.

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
| `src/controls.js` | Boutons, sélecteurs, champs et curseurs partagés. |
| `src/panels.js` | Panneaux Band, Performance, Mixer et Settings. |
| `src/app.js` | Structure commune, autres écrans et interactions. |
| `src/styles.css`, `src/panels.css` | Mise en page et apparence d’après les références. |
| `assets/` | Polices Inter embarquées et leur licence. |
| `scripts/` | Serveur de développement et construction autonome. |
| `tests/` | Tests du modèle et contrôle facultatif du navigateur. |

## Connexion au plugin

L’interface expose `window.Arrangia.store` et `window.Arrangia.connectEngine(adapter)`. Le moteur peut recevoir les commandes de l’UI et renvoyer son état validé, sans dépendance à une technologie de WebView particulière.

Le contrat, les exemples et les responsabilités du côté natif sont décrits dans [le guide d’intégration](docs/INTEGRATION.md). Le transport DAW, les événements MIDI, l’automation et la sauvegarde dans un projet hôte devront être reliés et testés dans le plugin natif. Lorsqu’un adaptateur hôte est connecté, la préécoute navigateur s’arrête et son bouton Play est désactivé pour éviter de superposer les deux transports. Le moteur Web Audio ne vaut pas validation d’un plugin AU/VST3.

## Polices

Les fichiers Inter sont distribués sous **SIL Open Font License 1.1**. Le texte de la licence est conservé dans `assets/FONT-LICENSE.txt`.
