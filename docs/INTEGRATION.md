# Intégration de l’interface ARRANGIA

## Périmètre livré

L’interface est construite en HTML, CSS et JavaScript classique. Elle peut être ouverte directement ou chargée dans une WebView. Le dépôt de départ ne contenait que son README : aucun code DSP, SDK PluginMaker, wrapper AU/VST3 ou protocole de communication existant n’a été importé.

Le modèle local fournit les contrôles, accords, patterns, styles, snapshots et changements d’état. Un moteur Web Audio lit ces données pour la préécoute navigateur. Depuis 0.3.0, le processeur JUCE dans `native/` assure le rendu C++, le transport hôte, le MIDI, l’automation et la sauvegarde du plugin. Les deux moteurs utilisent la même définition des accords et des patterns.

## Chargement

Le document source charge les fichiers dans cet ordre :

1. `src/data.js`
2. `src/model.js`
3. `src/score.js`
4. `src/native-session.js`
5. `src/midi.js`
6. `src/audio.js`
7. `src/controls.js`
8. `src/panels.js`
9. `src/app.js`
10. `src/native-host.js`

Les modules partagent le namespace `globalThis.Arrangia`. Après l’initialisation, `Arrangia.store` désigne le store affiché par l’application.

Le build `dist/ARRANGIA.html` incorpore ces mêmes fichiers et les polices, sans modifier l’API. Il n’utilise ni imports JavaScript ni chargements de ressources externes à l’exécution.

## API d’état

```js
const A = window.Arrangia;
const store = A.store;

const state = store.getState();
store.set('musicians.piano.level', 0.64);
store.set('musicians.piano.source', 'external');
store.set('musicians.piano.midiChannel', 3);

const unsubscribe = store.subscribe((state, metadata) => {
  // Observer le nouvel état validé. metadata précise l’action ou le champ.
});

const json = store.serialize();
store.restore(json);
unsubscribe();
```

| Méthode | Fonction |
| --- | --- |
| `getState()` | Lire un instantané de l’état courant. |
| `set(path, value)` | Modifier un champ identifié par son chemin. |
| `patch(object)` | Appliquer plusieurs changements d’état. |
| `subscribe(callback)` | Observer les modifications ; retourne une fonction de désabonnement. |
| `dispatch(action, payload)` | Exécuter ou transmettre une commande. |
| `applyStyle(id)` | Appliquer une configuration de style reconstruite. |
| `loadPreset(id)` | Charger une session disponible dans la banque ou les snapshots. |
| `generate({ variation, musician })` | Régénérer les données de pattern locales ; respecter les musiciens figés. |
| `saveSnapshot(name)` | Enregistrer un snapshot nommé. |
| `serialize()` | Produire l’état JSON exportable. |
| `restore(json)` | Valider puis restaurer un état. |
| `reset()` | Revenir aux valeurs initiales de la reconstruction. |

Pour un modèle isolé :

```js
const isolated = Arrangia.createStore({ storage: false });
```

La persistance par défaut utilise la clé `arrangia-ui-state-v1` dans `localStorage`. Une erreur de stockage ne bloque pas le modèle en mémoire. La version, les accords, les valeurs numériques et les structures restaurées sont validés ; un état refusé ne doit pas remplacer l’état utilisable.

## Adaptateur vers le moteur

Le pont se branche à l’aide de `Arrangia.connectEngine(adapter)`. L’adaptateur possède une méthode `dispatch` et peut fournir une méthode `subscribe` :

```js
// sendToHost et subscribeToHost sont fournis par le wrapper natif réel.
function attachArrangia(sendToHost, subscribeToHost) {
  return window.Arrangia.connectEngine({
    dispatch(command) {
      sendToHost(command);
    },
    subscribe(receiveState) {
      // Retourner la fonction qui désabonne du transport natif.
      return subscribeToHost(receiveState);
    }
  });
}
```

Cette fonction retourne une déconnexion. Les fonctions de transport de cet exemple sont des arguments à fournir : aucune API JUCE, PluginMaker ou WebView n’est présumée disponible.

### UI vers hôte

Une commande a cette enveloppe :

```js
{
  action: 'parameter-change',
  payload: { path: 'musicians.piano.level', value: 0.64 },
  state: { /* instantané complet de l’interface */ },
  source: 'ui',
  version: 1
}
```

À la connexion, l’interface émet `request-state`, sans champ `state`. L’hôte peut ainsi renvoyer la session déjà chargée avant toute synchronisation. Cette demande ne doit pas être interprétée comme une consigne d’écraser la session native avec les valeurs initiales de la page.

| Action | Payload |
| --- | --- |
| `parameter-change` | `{ path, value }` |
| `state-patch` | Objet de modifications partielles. |
| `generate` | `{ variation, musician }` |
| `style-change` | `{ id, suggestedBpm }` |
| `preset-load` | `{ id, snapshot }` |
| `snapshot-save` | `{ id, name }` |
| `session-restore` | `{ sessionName }` |
| `session-reset` | `null` |

`store.dispatch(action, payload)` peut aussi transmettre une commande spécifique, comme `reset-midi` avec `{ musician: 'piano' }`. Le moteur doit en définir le comportement ; la transmission de cette commande ne constitue pas un accusé de réussite sonore.

Un événement DOM `arrangia:command` est également émis lors de la transmission d’une commande. Il peut être utilisé pour observer l’interface ou pour un pont basé sur les événements. Choisir un seul chemin d’acheminement vers le moteur afin de ne pas exécuter chaque commande deux fois. Les événements `arrangia:error` et `arrangia:storage-error` signalent respectivement les erreurs du modèle et les problèmes de persistance locale.

### Hôte vers UI

Le callback fourni à `adapter.subscribe` reçoit un état complet ou un patch, directement ou dans une enveloppe `{ state: ... }`. Le modèle valide l’entrée, met à jour les contrôles et ne renvoie pas cette même mise à jour à l’hôte. Cela évite une boucle de synchronisation.

Le pont doit rester asynchrone lorsqu’il traverse la frontière native. Les traitements audio et les messages sortants MIDI appartiennent au moteur ; la page gère l’affichage et les gestes de contrôle. `Arrangia.isEngineConnected()` indique seulement qu’un adaptateur est attaché, sans établir de validation audio ou MIDI dans le DAW.

Les mesures réelles peuvent être transmises séparément à `Arrangia.updateTelemetry({ left, right, playing, clip, activity })`. Les niveaux `left` et `right` sont normalisés entre 0 et 1 ; `activity` associe un état actif aux identifiants des musiciens. Cette fonction met à jour les indicateurs sans recréer les contrôles.

## Principales données de session

| Données | Emplacement |
| --- | --- |
| Nom, preset, style, graine | `sessionName`, `presetId`, `styleId`, `seed` |
| Tonalité, métrique, tempo suggéré | `key`, `meter`, `bpm` |
| Mesures, accords, sections, musiciens actifs | `bars[]` |
| Contrôles d’ensemble | `chemistry`, `performance` |
| Mixage et effets | `master`, `effects` |
| Réglages des six musiciens | `musicians.drums`, `.bass`, `.piano`, `.guitar`, `.organ`, `.lead` |
| Pas de prévisualisation | `patterns` |
| Favoris et snapshots | `favoriteStyles`, `favoritePresets`, `snapshots` |
| Sélection et navigation | `activeTab`, `selectedMusician`, `selectedBar` |

Les sélections visuelles peuvent être conservées indépendamment des paramètres audio dans un wrapper natif. Le modèle local les inclut dans sa sérialisation pour reproduire une session de prévisualisation complète.

## Routage des six musiciens

Les sources utilisent les identifiants `internal`, `external` et `both`.

| Musicien | Canal MIDI initial |
| --- | ---: |
| Drums | 10 |
| Bass | 2 |
| Piano | 3 |
| Guitar | 4 |
| Organ | 5 |
| Lead | 6 |

L’interface stocke le canal, l’octave, la vélocité et la tessiture de chaque musicien. Le processeur natif applique ces champs à sa sortie MIDI. La prise en charge du MIDI émis par un instrument dépend des possibilités du DAW ; les tests du processeur vérifient les événements produits sans établir de compatibilité universelle avec tous les hôtes.

Le moteur connecté doit traiter les changements de source et les commandes de remise à zéro des notes : libérer les voix actives, émettre les note-off nécessaires et éviter le doublage interne lorsque la source choisie est External MIDI. Both représente un choix explicite de superposition. Un changement de canal doit également libérer les notes sur leur ancien canal.

## Pont natif JUCE

`src/native-host.js` s’active uniquement si `window.__JUCE__.backend` est présent. Il utilise `emitEvent` et `addEventListener`, fournis par JUCE. Le HTML et les polices sont servis depuis les données binaires embarquées ; la WebView autorise seulement la navigation vers ces ressources locales.

| Événement | Direction | Données |
| --- | --- | --- |
| `arrangia:command` | UI → C++ | Commande, état, révision UI et partition si elle a changé. |
| `arrangia:host-state` | C++ → UI | `{ state, ack }`, avec les valeurs actuelles des paramètres natifs. |
| `arrangia:telemetry` | C++ → UI | Niveaux, activité, transport, mesure, pas et BPM hôte. |
| `arrangia:import-session` | C++ → UI | Texte du fichier choisi par l’utilisateur, puis validé par le modèle. |
| `arrangia:file-saved` | C++ → UI | Confirmation d’écriture après la boîte de dialogue de sauvegarde. |
| `arrangia:host-error` | C++ → UI | Message d’erreur de l’opération. |

La demande initiale `request-state` restaure la session du processeur. Les contrôles restent inactifs jusqu’à ce premier état validé pour empêcher les valeurs initiales de remplacer une session DAW. Les mises à jour entrantes n’émettent aucune nouvelle commande. Une révision UI permet d’ignorer un ancien écho pendant un geste récent. Dans l’application autonome, `preview-play` et `preview-stop` pilotent le transport natif ; dans le plugin, le bouton indique **DAW** et la lecture suit l’hôte. Fermer ou masquer l’éditeur ne demande jamais l’arrêt du moteur natif.

### Partition et audio

`Arrangia.compileNativeScore(state)` valide et copie la session, puis transforme les événements du générateur commun en positions et durées exprimées en **noires**. Le schéma est `{ version: 1, beatsPerBar, bars: [{ musicians: [bool × 6], events: [{ beat, duration, musician, note, velocity }] }] }`. Le musicien est un index de 0 à 5 dans l’ordre batterie, basse, piano, guitare, orgue, soliste.

La compilation conserve tous les événements et les masques de section. Mute, Solo, Band, sources, transposition et paramètres MIDI sont appliqués par le processeur à la lecture. Déplacer un fader ne régénère donc pas la partition. Les accords, pas, registres, modes de jeu, paramètres d’expression ou métrique provoquent son recalcul. Generate et Variation restent des actions explicites dans l’éditeur ; une fois la partition transférée, la lecture ne dépend plus de JavaScript.

L’humanisation est déterministe : la partition native conserve le cycle compilé à chaque boucle. La préécoute navigateur peut faire varier l’humanisation d’un cycle à l’autre. Les profils sonores natifs reproduisent les familles de la préécoute, sans prétendre produire des échantillons identiques entre C++ et Web Audio.

Le processeur suit le BPM, la position PPQ et l’état de lecture de `AudioPlayHead`, boucle sur la longueur de l’arrangement et libère les notes aux arrêts ou changements de position. Les paramètres natifs de mixage et de routage sont accessibles à l’automation via `AudioProcessorValueTreeState`. L’état hôte comprend la session, ses snapshots et la partition compilée ; il peut être restauré et joué sans ouvrir l’éditeur.

La version 0.3.0 expose **119 paramètres natifs** : 17 globaux et 17 pour chacun des six musiciens. Les accords, styles, patterns et paramètres de génération font partie de la session ; ils ne constituent pas tous des paramètres d’automation du DAW. L’entrée MIDI joue le musicien sélectionné, même à l’arrêt du transport. Elle traite les Note On/Off et les commandes de remise à zéro CC120/123 ; sustain, pitch bend et MPE ne sont pas interprétés par cette première version.

Le processeur borne les partitions à 64 mesures et 32 768 notes, avec 8 192 actions par bloc. Il publie les compteurs d’épuisement MIDI ou de planification dans la télémétrie et programme un arrêt de récupération si ces limites sont atteintes. Les imports et exports de session sont limités à 8 Mio décodés. La validation des partitions et des fichiers chargés a lieu en dehors du callback audio.

### Vérifications

Les tests JavaScript contrôlent le modèle, la compilation des partitions, le pont de synchronisation et l’interface. Les tests C++ contrôlent le DSP portable et le véritable `processBlock` avec un hôte de test : transport, signal, automation, MIDI et rappel d’état sans éditeur.

Depuis 0.3.1, un hôte indépendant charge le fichier VST3 compilé et teste ces échanges à travers son wrapper. Une application GUI ouvre séparément l’éditeur de production avec la WebView du système, vérifie le premier état reçu, une modification depuis le DOM, le redimensionnement et la restauration après réouverture. Ce contrôle utilise le véritable pont JUCE ; le test navigateur du pont reste un contrôle complémentaire avec un hôte simulé.

Le workflow macOS valide aussi le wrapper Audio Unit avec `auval`. La validation pratique des interfaces et du routage dans chaque DAW reste distincte de ces tests automatisés.

Voir [le guide natif](../native/README.md) pour les prérequis, sorties de compilation et installations.

## Préécoute navigateur

`Arrangia.preview` est l’instance de lecture autonome reliée au store de l’interface. Elle reste arrêtée au chargement ; l’appel à `start()` doit suivre un geste utilisateur. Elle ne s’attache pas à `connectEngine` et ne se présente donc pas comme un hôte natif.

```js
await Arrangia.preview.start();
const transport = Arrangia.preview.getStatus();
Arrangia.preview.stop();
```

Le moteur de préécoute observe l’état, planifie les notes sur l’horloge audio et transmet les niveaux de sortie à `updateTelemetry`. Les champs `barIndex` et `step` de la télémétrie permettent d’afficher le curseur de lecture sans changer la mesure sélectionnée par l’utilisateur.

`connectEngine(adapter)` émet également l’événement DOM `arrangia:engine-connection` avec `{ connected: true }` ; la déconnexion émet `false`. L’interface coupe sa préécoute dès la connexion. Le moteur de préécoute refuse lui-même de démarrer lorsqu’un adaptateur est attaché. Un hôte doit continuer à alimenter la télémétrie réelle et son transport.

Pour les vérifications, `Arrangia.renderPreview(state, options)` rend le même ensemble dans un `OfflineAudioContext` et retourne un `AudioBuffer`. L’appel est borné en durée et en taille ; il n’émet aucun son dans la sortie du navigateur. Voir [AUDIO.md](AUDIO.md) pour le périmètre sonore.

`Arrangia.validateSession(state)` valide une session sans créer de store ni envoyer de commande à un hôte. `Arrangia.exportMIDI(state)` utilise cette validation puis retourne les octets d’un Standard MIDI File type 1. L’export ne dépend pas de la connexion d’un adaptateur et ne modifie pas son état.
