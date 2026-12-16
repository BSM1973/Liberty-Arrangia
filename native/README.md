# ARRANGIA natif — version de développement 0.5.0

Cette version intègre l’interface ARRANGIA dans un instrument **Audio Unit, VST3 et Standalone**. Le processeur C++ synthétise les six musiciens et suit le transport de l’hôte. L’éditeur utilise les ressources HTML, JavaScript et polices embarquées dans le binaire ; aucun serveur web local ni téléchargement de l’interface n’est nécessaire.

Il s’agit d’un moteur natif créé pour ce projet. Le dépôt ne contenait pas le moteur DSP ni les banques du projet PluginMaker d’origine. Les 50 styles et 100 sessions de départ ont été reconstruits pour cette version.

## Binaires et installation

Le workflow **Native AU VST3 and Standalone** fournit deux archives de développement :

| Système | Architecture | Contenu |
|---|---|---|
| macOS 11 ou plus récent | Universel : Intel `x86_64` et Apple Silicon `arm64` | `ARRANGIA.component`, `ARRANGIA.vst3`, `ARRANGIA.app` |
| Windows 64 bits | `x64` | `ARRANGIA.vst3`, `ARRANGIA.exe` |

Les archives portent la mention **unsigned-development**. Elles ne sont pas signées avec un certificat développeur et ne sont pas notarisées. Les bundles macOS reçoivent une signature locale **ad hoc**, vérifiée avant leur validation ; elle permet leur chargement sur Apple Silicon et ne constitue pas une notarisation. Les réglages de sécurité habituels du système restent applicables.

### macOS

Fermer la station audionumérique avant de copier les bundles. Conserver les dossiers `.component` et `.vst3` complets.

- Audio Unit : `~/Library/Audio/Plug-Ins/Components/ARRANGIA.component`.
- VST3 : `~/Library/Audio/Plug-Ins/VST3/ARRANGIA.vst3`.
- Application autonome : copier `ARRANGIA.app` dans le dossier Applications de votre choix.

Relancer la station audionumérique puis son analyse des instruments si nécessaire. L’Audio Unit est déclaré comme instrument (`aumu`), avec le fabricant `Lbms` et le sous-type `Arng`.

### Windows

Copier le dossier `ARRANGIA.vst3` complet dans le dossier VST3 utilisé par l’hôte, généralement `C:\Program Files\Common Files\VST3`. Extraire `ARRANGIA.exe` pour lancer l’application autonome.

L’éditeur nécessite **Microsoft Edge WebView2 Runtime**. Le chargeur WebView2 est lié statiquement au plugin ; le moteur WebView2 reste un composant du système. La compilation utilise le runtime C++ de Visual Studio 2022 ; les bibliothèques d’exécution Microsoft Visual C++ x64 doivent être disponibles sur le poste.

### Utilisation

Charger ARRANGIA sur une piste instrument, puis démarrer le transport de la station audionumérique. Le calcul du son continue lorsque l’éditeur est fermé. Le routage **Internal**, **External MIDI** ou **Both** permet de choisir la sortie de chaque musicien. La réception du MIDI émis par un instrument dépend des possibilités de routage de l’hôte.

Dans l’application autonome, sélectionner le périphérique audio avec les réglages de l’application et utiliser son transport. Les versions navigateur et native utilisent la même interface ; le son natif est calculé dans le processeur C++.

### Remplacer un instrument par un plugin

Chaque tranche possède un bouton **Plugin…**. **Scan installed** recherche les
instruments dans les emplacements habituels ; **Browse…** ajoute un fichier ou
bundle choisi à la liste. Sélectionner l’instrument puis **Load instrument**.
**Open editor** ouvre ses réglages ; **Use internal instrument** le retire et
réactive la synthèse de la tranche. Un bypass rend l’instrument local silencieux.

Les formats hébergés sont VST3 sur les deux plateformes et Audio Unit sur Mac.
Le plugin reçoit les notes du musicien sur son propre canal 1. Le réglage
**DAW MIDI channel** concerne la sortie MIDI vers l’hôte, indépendante du plugin
chargé. Les modes **Local instrument**, **MIDI to DAW** et **Local + MIDI to DAW**
conservent les valeurs de routage des sessions précédentes.

Les projets du DAW mémorisent la description et l’état de chaque instrument.
Un plugin manquant est signalé sans remplacement automatique de son son.
Les exports JSON d’arrangement et les snapshots de l’interface ne contiennent
pas les états binaires des plugins. L’hébergement d’un instrument commercial
nécessite son installation, son activation et une architecture compatible avec
le processus ARRANGIA. Les effets audio, les VST2 et les AAX ne font pas partie
de ce rack d’instruments.

## Compiler

Prérequis communs : **Node.js 22**, **CMake 3.22 ou ultérieur**, Git et un compilateur C++17. Le projet utilise le commit JUCE fixé `e929d107f59a7d14d826236bbe66fcc4ee46fdc8`, version 8.0.18 avec correctifs de sécurité.

Préparer les ressources embarquées :

```bash
npm test
npm run native:prepare
```

Cette commande construit `dist/ARRANGIA.html` et génère `native/generated/default_session.json`. CMake refuse une configuration native si ces fichiers manquent.

### macOS avec Xcode Command Line Tools

```bash
cmake -S . -B build/native \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_OSX_ARCHITECTURES="x86_64;arm64" \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=11.0
cmake --build build/native --config Release --parallel 2
ctest --test-dir build/native -C Release --output-on-failure
```

### Windows avec Visual Studio 2022

Installer la charge de travail **Développement Desktop en C++** et un SDK Windows. Exécuter les commandes suivantes dans PowerShell avec CMake et NuGet disponibles :

```powershell
nuget install Microsoft.Web.WebView2 -Version 1.0.3485.44 -OutputDirectory build/webview2 -NonInteractive
cmake -S . -B build/native -G "Visual Studio 17 2022" -A x64 `
  "-DJUCE_WEBVIEW2_PACKAGE_LOCATION=$PWD/build/webview2"
cmake --build build/native --config Release --parallel 2
ctest --test-dir build/native -C Release --output-on-failure
```

`JUCE_WEBVIEW2_PACKAGE_LOCATION` désigne le dossier **parent** du répertoire `Microsoft.Web.WebView2.1.0.3485.44` téléchargé par NuGet. Le CMake active `NEEDS_WEBVIEW2` et `JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING` pour éviter la dépendance à un `WebView2Loader.dll` séparé.

### Fournir un checkout JUCE existant

CMake télécharge la révision fixée si aucun chemin JUCE n’est fourni. Pour réutiliser un checkout, ajouter :

```text
-DARRANGIA_JUCE_SOURCE_DIR=/chemin/vers/JUCE
```

Lorsque Git peut lire ce checkout, CMake vérifie son commit avant de l’utiliser. Les dépendances sont nécessaires pendant la compilation ; l’interface embarquée n’a ensuite aucun accès réseau à effectuer pour se charger.

### Tester uniquement le cœur de synthèse

Cette variante fonctionne aussi sur Linux. Elle n’utilise ni JUCE ni les ressources web et ne produit pas de plugin graphique :

```bash
cmake -S . -B build/core -DARRANGIA_CORE_ONLY=ON -DCMAKE_BUILD_TYPE=Release
cmake --build build/core --parallel 2
ctest --test-dir build/core --output-on-failure
```

Les sorties complètes se trouvent dans `build/native/ARRANGIA_artefacts/Release`, classées par format. La compilation n’installe pas automatiquement les plugins dans les dossiers système.

## Ce que vérifie la CI

Le workflow compile les deux architectures macOS et Windows x64, puis exécute les tests du cœur DSP et du **véritable `ArrangiaAudioProcessor::processBlock`** : signal stéréo, transport hôte et arrêt, changement de position PPQ, automation du master, restauration d’état, routage MIDI Internal/External/Both et fonctionnement sans éditeur ouvert.

Depuis la version 0.3.1, un **hôte VST3 indépendant** charge également le bundle construit. Ce contrôle traverse le wrapper distribué : découverte de l’instrument, paramètres, rendu audio, transport, automation, sortie MIDI et restauration de l’état dans une nouvelle instance. Le test ne se limite donc pas à appeler directement le processeur lié aux tests unitaires.

Un second programme ouvre **l’éditeur de production dans une fenêtre native**. Il utilise WKWebView sur macOS et WebView2 sur Windows, attend la restauration effective de la session dans la page, exerce une commande de l’interface et vérifie la fermeture/réouverture ainsi que le redimensionnement. Une page qui ne termine pas son chargement fait échouer le contrôle. Ce programme nécessite une session graphique ; les tests du cœur et du processeur restent utilisables sans fenêtre.

Sur macOS, il vérifie les identifiants du plist, copie l’Audio Unit construit dans le dossier utilisateur du runner, actualise le registre des composants et attend sa détection pendant 30 secondes au maximum. Il exécute ensuite :

```bash
auval -v aumu Arng Lbms
```

Un échec de ces contrôles fait échouer la compilation CI. Les archives de binaires sont produites après les tests ; les journaux CTest, le rapport de l’éditeur et les résultats `auval` sont conservés comme artefacts, y compris lorsqu’une vérification échoue. Une capture de l’écran natif est jointe lorsque le système l’autorise ; son absence n’est pas présentée comme une validation visuelle. Ces contrôles ne constituent pas une qualification dans chaque DAW commercial. La CI n’effectue aucune publication de release ni déploiement sur un poste utilisateur.

## Fichiers principaux

| Fichier | Rôle |
|---|---|
| `core/ArrangiaSynth.h` et `.cpp` | Synthèse C++17 indépendante de JUCE |
| `NativeSession.h` et `.cpp` | Validation et transfert de la session native |
| `PluginProcessor.h` et `.cpp` | Audio, MIDI, paramètres et transport de l’hôte |
| `PluginEditor.h` et `.cpp` | Éditeur web embarqué et échanges avec le processeur |
| `tests/SynthTests.cpp` | Vérification du cœur DSP |
| `tests/ProcessorTests.cpp` | Vérification du processeur réellement lié aux plugins |
| `tests/PluginHostTests.cpp` | Chargement et traitement du bundle VST3 dans un hôte indépendant |
| `tests/EditorTests.cpp` | Ouverture de la WebView native, restauration, interactions et réouverture |
| `../scripts/prepare-native.cjs` | Génération de la session et des ressources natives |
| `../CMakeLists.txt` | Cibles AU, VST3, Standalone et tests |

Le namespace des données binaires générées est `ArrangiaAssets`, dans `ArrangiaAssets.h`. Les deux ressources sont `ARRANGIA_html` et `default_session_json` avec leurs constantes `Size`.

## Références de compilation

- [JUCE CMake API à la révision utilisée](https://github.com/juce-framework/JUCE/blob/e929d107f59a7d14d826236bbe66fcc4ee46fdc8/docs/CMake%20API.md).
- [Recherche du SDK WebView2 dans JUCE](https://github.com/juce-framework/JUCE/blob/e929d107f59a7d14d826236bbe66fcc4ee46fdc8/extras/Build/CMake/FindWebView2.cmake).
- [Images GitHub Actions disponibles](https://github.com/actions/runner-images/blob/main/README.md).
- [Licence JUCE](https://github.com/juce-framework/JUCE/blob/e929d107f59a7d14d826236bbe66fcc4ee46fdc8/LICENSE.md).
- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
