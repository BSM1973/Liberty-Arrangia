# ARRANGIA — préécoute sonore et export MIDI

## Écouter l’arrangement

Ouvrir `dist/ARRANGIA.html`, puis cliquer sur **Play** dans le bandeau. Le navigateur synthétise les instruments localement ; aucun fichier sonore, instrument externe ou service en ligne n’est chargé. **Stop** coupe les notes et les effets. Un nouveau Play repart de la première mesure.

Le tempo est réglable dans **Tempo / BPM**, à droite du bandeau. Dans une petite fenêtre, un champ BPM apparaît à côté de Play. Le tempo est exprimé à la noire. Une mesure de 6/8 dure donc trois noires ; chaque mesure est représentée par les seize cellules de la grille, quelle que soit sa métrique.

La lecture boucle sur les mesures du morceau. Le cadre de la mesure et la colonne de pas signalent la position lue. La mesure sélectionnée pour l’édition reste indépendante. Changer d’onglet ne redémarre pas la lecture. Les vumètres sont alimentés par les échantillons de sortie du graphe audio.

## Notes et instruments

Le moteur de partition convertit chaque cellule active en un événement daté. Les valeurs des cellules règlent la vélocité ; les silences restent des silences. Les parties suivent les accords réellement saisis, y compris les accords enrichis et les basses de slash. Une basse `G/B` commence ainsi sur Si. Les voix de piano, guitare et orgue occupent des registres différents ; la guitare répartit légèrement les attaques entre ses cordes. Le soliste utilise les notes de l’accord.

**Global transpose**, **Register** et **Voice leading** agissent sur les notes de préécoute. Les paramètres de groove, swing, humanisation, dynamique et énergie façonnent les accents et le placement rythmique. Les variations restent reproductibles pour une même graine et une même session. La sélection des musiciens dans chaque mesure, Mute, Solo et Band sont respectés.

**Generate** applique les choix de rythme et de densité à la grille. **Variation** change la graine ; une régénération individuelle ne change que la partie choisie. **Freeze** préserve les pas du musicien pendant ces opérations. La ligne Harmony est un repère de l’interface et ne génère pas une septième partie ; les accords se modifient dans Song Architect.

Les sons sont des synthèses originales de préécoute. Les noms comme Concert Grand-inspired ou Steel String-inspired décrivent leur intention sonore ; ils ne désignent pas des multisamples ni la récupération du moteur PluginMaker d’origine. La validation automatique du signal ne remplace pas une appréciation musicale sur des enceintes ou un casque.

## Mixage et couleur sonore

Les six profils de chaque musicien modifient ses harmoniques et/ou son articulation, soit 36 profils au total. Les contrôles de niveau, panoramique, Tone, Attack, Decay et Release sont reliés à la synthèse. Le mixeur applique volume, trim, largeur stéréo, tonalité, compression, saturation et limiteur au bus master. Les envois par musicien alimentent une réverbération et un délai partagés ; les retours, le temps de délai, le feedback et le chorus sont réglables.

La préécoute limite sa polyphonie par musicien ; en cas de dépassement, les voix les plus anciennes sont libérées. Le rendu offline accepte 1 à 64 mesures, mais refuse une durée au-delà de 90 secondes ou plus de 6 000 événements de note. Ces bornes concernent le rendu en mémoire ; la lecture normale peut boucler sur tout le morceau. Le fichier MIDI peut contenir les 64 mesures sans créer de buffer audio.

## Transport et changements en cours de lecture

La planification utilise l’horloge du contexte audio et un horizon court. Les gestes de mixage modifient les gains et les panoramiques du graphe. Les modifications de partition sont prises en compte par la planification suivante. Une nouvelle session peut remplacer l’arrangement pendant que la page reste ouverte ; **Stop** permet toujours de repartir proprement de la première mesure.

La préécoute n’ouvre pas le microphone et ne démarre pas automatiquement au chargement. Si le navigateur interrompt sa sortie audio, relancer Play après avoir rétabli la sortie sonore. La connexion d’un adaptateur natif avec `Arrangia.connectEngine` arrête la préécoute et désactive son Play : le transport de l’hôte devient responsable de la lecture.

## Export MIDI pour le DAW

Dans **Settings → Session State → Export MIDI**, télécharger `ARRANGIA-arrangement.mid`. Importer ce fichier dans le DAW, puis choisir un instrument pour chaque piste.

L’export est un **Standard MIDI File de type 1** avec une piste de tempo et six pistes de musiciens. Il contient le tempo, la métrique, les marqueurs de sections et d’accords, les notes et leurs durées, ainsi que les canaux MIDI réglés dans ARRANGIA. Il utilise une résolution de 480 ticks par noire. Les niveaux et panoramiques sont transmis par CC7 et CC10. Aucun changement de programme n’est imposé aux instruments du DAW.

Contrairement à l’écoute interne, le fichier inclut également les parties dont la source est **External MIDI**. Les musiciens coupés par Mute, Solo, Band ou par la mesure restent exclus. Les réglages **MIDI output octave**, **MIDI velocity**, **Lowest MIDI note** et **Highest MIDI note** s’appliquent à l’export ; ils ne modifient pas la synthèse interne. La tessiture replie les notes par octaves en conservant leur classe de hauteur et écarte celles qui ne rentrent pas dans la plage demandée. Une vélocité MIDI nulle retire les notes du musicien.

Chaque note possède un note-off. Les répétitions d’une même hauteur sur une piste sont raccourcies au début de la suivante afin d’éviter des coupures tardives ou des notes qui restent actives. Les canaux sont conservés tels que choisis ; utiliser des canaux différents si les pistes pilotent plusieurs parties d’un même instrument multitimbral.

Le fichier ne transporte pas les oscillateurs, les effets Web Audio ni le son des instruments. Il ne constitue pas un routage MIDI en direct. Les spécifications de référence sont celles des [Standard MIDI Files de la MIDI Association](https://midi.org/standard-midi-files).

## APIs disponibles

```js
// Lecture réelle, après un clic utilisateur.
await Arrangia.preview.start();
const status = Arrangia.preview.getStatus();
Arrangia.preview.stop();

// Partition d’une mesure ; aucun objet audio n’est créé.
const state = Arrangia.store.getState();
const timing = Arrangia.scoreTiming(state);
const bar = Arrangia.scoreBar(state, 0);

// Fichier MIDI indépendant de l’état du transport et du pont hôte.
const bytes = Arrangia.exportMIDI(state); // Uint8Array

// Rendu PCM silencieux dans la sortie physique, utilisé pour les vérifications.
const audio = await Arrangia.renderPreview(state, {
  bars: 4, sampleRate: 22050, tail: 0.5, maxSeconds: 90
});
```

La synthèse et le rendu offline reposent sur les primitives de la [Web Audio API](https://www.w3.org/TR/webaudio/). Le rendu est borné pour éviter de créer un buffer démesuré. Les captures audio produites par la CI utilisent le même code de synthèse que Play.

## Ce qui reste natif

Le moteur navigateur décrit ici ne charge pas de plugins tiers, ne suit pas directement le transport d’un DAW et n’émet pas de messages MIDI vers ses pistes en temps réel. Il offre l’export MIDI et la sauvegarde JSON. Depuis 0.3.0, une version **AU / VST3 / Standalone** utilise la même interface avec un moteur C++ distinct, le transport hôte et une sortie MIDI : voir [le guide natif](../native/README.md). Sa connexion coupe automatiquement la préécoute Web Audio.
