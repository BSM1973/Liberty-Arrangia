/* Explicit, presentation-only localisation. Session values and user text are
 * never translated or persisted here. Native instances and new browsers start
 * in French; a user's language choice lives in its own local preference. */
(function (global) {
  'use strict';
  const A = global.Arrangia = global.Arrangia || {};
  const STORAGE_KEY = 'arrangia.language';
  const dictionaries = { fr: Object.create(null), en: Object.create(null) };
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const listeners = new Set();
  const fr = {
    'Language': 'Langue', 'Interface language': 'Langue de l’interface',
    'French': 'Français', 'English': 'Anglais',
    'COMPOSE': 'COMPOSER', 'ARRANGE': 'ARRANGER', 'BAND': 'GROUPE',
    'PERFORMANCE': 'JEU', 'STYLES': 'STYLES', 'PRESETS': 'SESSIONS',
    'MIXER': 'MIXAGE', 'SETTINGS': 'RÉGLAGES',
    'INTELLIGENT VIRTUAL BAND': 'GROUPE VIRTUEL INTELLIGENT',
    'THE BAND THAT PLAYS WITH YOU.': 'LE GROUPE QUI JOUE AVEC VOUS.',
    'Workspaces': 'Espaces de travail', 'ARRANGIA workspaces': 'Espaces de travail ARRANGIA',
    'Session': 'Session', 'Save': 'Enregistrer', 'Save the current session': 'Enregistrer la session actuelle',
    'METER': 'MESURE', 'Time signature': 'Signature rythmique', 'Musical key': 'Tonalité',
    'TEMPO / BPM': 'TEMPO / BPM', 'Master': 'Général', 'Audio output meters': 'Niveaux de sortie audio',
    'Band': 'Groupe', 'Generate': 'Générer', '✦ Generate': '✦ Générer', 'Variation': 'Variation',
    'SEED': 'GRAINE', 'SEED {seed}': 'GRAINE {seed}',
    'Preview transport': 'Transport de l’aperçu', 'Play': 'Lire', 'Playing': 'Lecture', 'Starting': 'Démarrage',
    'Start audio preview': 'Démarrer l’aperçu audio', 'Stop audio preview': 'Arrêter l’aperçu audio',
    'Stop preview and silence all notes': 'Arrêter l’aperçu et couper toutes les notes',
    'PREVIEW TRANSPORT': 'TRANSPORT DE L’APERÇU', 'DAW TRANSPORT': 'TRANSPORT DU DAW',
    'Preview tempo in BPM': 'Tempo de l’aperçu en BPM', 'Preview tempo in quarter notes per minute': 'Tempo de l’aperçu en noires par minute',
    'Playback follows the connected DAW': 'La lecture suit le DAW connecté',
    'Use the connected DAW transport.': 'Utilisez le transport du DAW connecté.',
    'Play the arrangement with the selected local instruments': 'Jouer l’arrangement avec les instruments locaux sélectionnés',
    'Tempo follows the DAW.': 'Le tempo suit celui du DAW.',
    'Use the transport in your connected host.': 'Utilisez le transport de votre hôte connecté.',
    'Audio preview is unavailable in this browser.': 'L’aperçu audio est indisponible dans ce navigateur.',
    'Audio could not start. Press Play again to enable sound.': 'L’audio n’a pas démarré. Appuyez à nouveau sur Lire pour activer le son.',
    'Audio could not start in this browser.': 'L’audio n’a pas pu démarrer dans ce navigateur.',
    'Style Universe': 'Univers des styles', 'Style browser': 'Navigateur de styles',
    '01 / STYLE UNIVERSE': '01 / UNIVERS DES STYLES', '50 original musical grooves': '50 grooves musicaux originaux',
    'Show favorite styles': 'Afficher les styles favoris', 'Search all styles': 'Rechercher dans tous les styles',
    'Search styles': 'Rechercher un style', 'Search the universe…': 'Explorer les styles…',
    'Genre filter': 'Filtrer par genre', 'Tempo filter': 'Filtrer par tempo', 'Mood filter': 'Filtrer par ambiance',
    'All genres': 'Tous les genres', 'Any tempo': 'Tous les tempos', 'Every mood': 'Toutes les ambiances',
    'Slow · < 90': 'Lent · < 90', 'Medium · 90–130': 'Modéré · 90–130', 'Fast · > 130': 'Rapide · > 130',
    'Apply {name}': 'Appliquer {name}', 'Favorite {name}': 'Ajouter {name} aux favoris',
    'No matching styles.': 'Aucun style ne correspond.', 'Try a different search or filter.': 'Essayez une autre recherche ou un autre filtre.',
    'Previous style': 'Style précédent', 'Next style': 'Style suivant',
    'Selecting a style applies its groove to your chords. Tempo is a recommendation; playback uses the host or preview transport.': 'Choisir un style applique son groove à vos accords. Le tempo est indicatif ; la lecture utilise le transport de l’hôte ou de l’aperçu.',
    'Edit bar {bar}: {chord}': 'Modifier la mesure {bar} : {chord}', 'BAR {bar}': 'MES. {bar}', 'BAR': 'MES.',
    'Edit bar {number}: {chord}': 'Modifier la mesure {number} : {chord}',
    'EDIT BAR {number}': 'MODIFIER LA MESURE {number}', 'Bar {number} · {chord}': 'Mesure {number} · {chord}',
    '{count} beats': '{count} temps', '{count} bars · {key} tonic · {meter}': '{count} mesures · tonique {key} · {meter}',
    'ARRANGIA music arranger': 'ARRANGIA, arrangeur musical',
    'Chord editor': 'Éditeur d’accords', 'EDIT BAR {bar}': 'MODIFIER LA MESURE {bar}',
    '{section} · {beats} beats': '{section} · {beats} temps', 'Chord for selected bar': 'Accord de la mesure sélectionnée',
    'Apply chord': 'Appliquer l’accord',
    'Triads, sevenths, suspended, 6 / 9 / 11 / 13, diminished and slash chords.': 'Triades, septièmes, accords suspendus, 6 / 9 / 11 / 13, diminués et accords avec basse renversée.',
    'Section': 'Section', 'Duration': 'Durée', '{count} bar': '{count} mesure', '{count} bars': '{count} mesures',
    'Repeat': 'Répéter', 'Repeat the selected chord for this duration': 'Répéter l’accord sélectionné sur cette durée',
    '02 / SONG ARCHITECT': '02 / ARCHITECTE MUSICAL',
    '{bars} bars · {key} tonic · {meter}': '{bars} mesures · tonique {key} · {meter}',
    'READY': 'PRÊT', 'Choose a musical starting point…': 'Choisir une progression de départ…',
    'Progression library': 'Bibliothèque de progressions',
    '03 / BAND CHEMISTRY': '03 / COHÉSION DU GROUPE', 'Six musicians. One musical intention.': 'Six musiciens. Une même intention musicale.',
    'Band energy': 'Énergie du groupe', 'Band interaction': 'Interaction du groupe',
    'Arrangement density': 'Densité de l’arrangement', 'Humanize': 'Humanisation', 'Complexity': 'Complexité', 'Swing': 'Swing',
    'Shared accents · harmonic space': 'Accents partagés · espace harmonique',
    'Controlled, repeatable performance': 'Interprétation maîtrisée et reproductible',
    'Inherit current style': 'Suivre le style actuel',
    '02 / SONG ARCHITECT / ARRANGE': '02 / ARCHITECTE MUSICAL / ARRANGEMENT',
    'Design the ensemble’s journey. Up to 64 bars.': 'Dessinez le parcours du groupe. Jusqu’à 64 mesures.',
    "Design the ensemble's journey. Up to 64 bars.": 'Dessinez le parcours du groupe. Jusqu’à 64 mesures.',
    'Bars': 'Mesures', 'SECTION CHARACTER': 'CARACTÈRE DE LA SECTION',
    'Editing the selected bar. Copy to its section, then Generate to refresh rhythms.': 'Modifiez la mesure sélectionnée. Appliquez-la à sa section, puis générez pour actualiser les rythmes.',
    'Musical family': 'Famille musicale', 'Section energy': 'Énergie de la section',
    'MUSICIANS IN THIS BAR': 'MUSICIENS DANS CETTE MESURE',
    'Apply to this section': 'Appliquer à cette section', 'Remove selected bar': 'Supprimer la mesure sélectionnée',
    '{count} musicians · energy {energy}%': '{count} musiciens · énergie {energy} %',
    'All sessions': 'Toutes les sessions', 'My snapshots': 'Mes sauvegardes',
    '06 / PRESETS / MUSICAL SESSIONS': '06 / PRÉRÉGLAGES / SESSIONS MUSICALES',
    '100 factory arrangements plus your own snapshots.': '100 arrangements d’usine et vos propres sauvegardes.',
    'Save as…': 'Enregistrer sous…', 'Find your next session…': 'Trouver votre prochaine session…',
    'Search sessions': 'Rechercher une session', 'Show favorite sessions': 'Afficher les sessions favorites',
    'No matching sessions.': 'Aucune session ne correspond.', 'SESSION NOTES': 'NOTES DE SESSION',
    'Your saved arrangement, musician settings and mixer balance.': 'Votre arrangement, les réglages des musiciens et l’équilibre du mixage.',
    'Load session': 'Charger la session', 'Favorite': 'Favori', 'Previous': 'Précédent', 'Next': 'Suivant',
    '‹ Previous': '‹ Précédent', 'Next ›': 'Suivant ›', 'Random': 'Au hasard', 'Reset': 'Réinitialiser',
    'Virtual band mixer': 'Mixage du groupe virtuel', '04 / VIRTUAL BAND': '04 / GROUPE VIRTUEL',
    'Internal synths · native plug-in instruments': 'Synthèses internes · instruments plugins natifs',
    'ENSEMBLE / 06': 'ENSEMBLE / 06', 'Select {musician}': 'Sélectionner {musician}',
    'Output route: {route}': 'Sortie : {route}', '{musician} internal instrument tone': 'Timbre interne : {musician}',
    'Mute {musician}': 'Couper {musician}', 'Solo {musician}': 'Écouter {musician} en solo',
    'Freeze {musician}': 'Figer {musician}', 'Regenerate {musician}': 'Régénérer {musician}',
    'FREEZE': 'FIGER', 'Musician': 'Musicien',
    'Save musical session': 'Enregistrer la session musicale',
    'Keep this arrangement, its musician settings and mixer balance as your own snapshot. Hosted plug-in states are saved in the native host project.': 'Sauvegardez cet arrangement, les réglages des musiciens et l’équilibre du mixage. Les états des plugins hébergés sont enregistrés dans le projet de l’hôte natif.',
    'Session name': 'Nom de la session', 'Cancel': 'Annuler', 'Save session': 'Enregistrer la session',
    'Reset the current session?': 'Réinitialiser la session actuelle ?',
    'Return to the first arrangement. Save a snapshot first if you want to keep your current changes.': 'Revenir à l’arrangement initial. Enregistrez d’abord une sauvegarde pour conserver vos modifications.',
    'Reset session': 'Réinitialiser la session',
    'Enter a valid chord, for example C, Am7, Dsus4 or G/B.': 'Saisissez un accord valide, par exemple C, Am7, Dsus4 ou G/B.',
    'Bar {bar} · {chord}': 'Mesure {bar} · {chord}',
    'Session exported.': 'Session exportée.', 'Session restored.': 'Session restaurée.', 'Session loaded.': 'Session chargée.',
    'First session restored.': 'Session initiale restaurée.', 'File saved.': 'Fichier enregistré.',
    'MIDI exported · six musician tracks, tempo and chord markers.': 'MIDI exporté · six pistes de musiciens, tempo et repères d’accords.',
    'Choose an ARRANGIA session smaller than 8 MB.': 'Choisissez une session ARRANGIA de moins de 8 Mo.',
    'This file is not a valid ARRANGIA session.': 'Ce fichier n’est pas une session ARRANGIA valide.',
    'Chord repeated across {count} bars.': 'Accord répété sur {count} mesures.',
    'Character applied to {section}.': 'Caractère appliqué à la section {section}.',
    'An arrangement needs at least one bar.': 'Un arrangement doit contenir au moins une mesure.',
    'Arrangement pattern generated · seed {seed}': 'Motif de l’arrangement généré · graine {seed}',
    'New variation · seed {seed}': 'Nouvelle variation · graine {seed}',
    'Unfreeze this musician before regenerating its part.': 'Défigez ce musicien avant de régénérer sa partie.',
    '{musician} pattern regenerated.': 'Partie de {musician} régénérée.', '{name} selected.': '{name} sélectionné.',
    'Session saved: {name}': 'Session enregistrée : {name}', 'Unable to save session.': 'Impossible d’enregistrer la session.',
    'MIDI reset sent to engine.': 'Réinitialisation MIDI envoyée au moteur.',
    'MIDI reset requested. Connect the host engine to send notes-off.': 'Réinitialisation MIDI demandée. Connectez le moteur hôte pour envoyer les fins de notes.',
    'This action could not be completed.': 'Cette action n’a pas pu être effectuée.', 'Unable to change this value.': 'Impossible de modifier cette valeur.',
    'Virtual Band sound and pattern': 'Son et motifs du groupe virtuel',
    '04 / VIRTUAL BAND / SOUND & PATTERN': '04 / GROUPE VIRTUEL / SON ET MOTIF',
    'Every control shapes the instrument or its generated part.': 'Chaque réglage façonne l’instrument ou la partie qu’il joue.',
    'Selected musician': 'Musicien sélectionné', 'Instrument sound and MIDI controls': 'Réglages du son et du MIDI',
    'Internal instrument tone': 'Timbre de l’instrument interne', 'Rhythmic pattern': 'Motif rythmique', 'Register': 'Registre',
    'Output route': 'Routage de sortie', 'DAW MIDI channel': 'Canal MIDI vers le DAW', 'DAW channel': 'Canal du DAW',
    'MIDI output octave': 'Octave de sortie MIDI', 'MIDI velocity': 'Vélocité MIDI', 'MIDI lanes': 'Pistes MIDI',
    'Reset MIDI notes': 'Couper les notes MIDI', 'Lowest MIDI note': 'Note MIDI la plus grave', 'Highest MIDI note': 'Note MIDI la plus aiguë',
    'Note density': 'Densité des notes', 'Tone': 'Timbre', 'Reverb send': 'Envoi de réverbération', 'Delay send': 'Envoi de délai',
    'Decay': 'Déclin', 'Attack': 'Attaque', 'Release': 'Relâchement', 'Level': 'Niveau', 'Pan': 'Panoramique',
    'Open the plug-in editor to shape its sound. Dimmed controls belong to the internal synth.': 'Ouvrez l’éditeur du plugin pour régler son son. Les commandes grisées appartiennent à la synthèse interne.',
    'PATTERN AT A GLANCE / FIRST 16 STEPS': 'APERÇU DU MOTIF / 16 PREMIERS PAS',
    'First sixteen generated steps': 'Seize premiers pas générés', 'Step {step}: {value}': 'Pas {step} : {value}',
    'Local = internal synth or hosted plug-in. MIDI = DAW output. Octave, velocity and note range affect plug-in and outgoing MIDI. Register shapes the part. Generate applies pattern choices.': 'Local = synthèse interne ou plugin hébergé. MIDI = sortie vers le DAW. Octave, vélocité et étendue des notes agissent sur le plugin et le MIDI sortant. Le registre façonne la partie. Générer applique les choix de motif.',
    'Edit steps': 'Modifier les pas', 'Groove': 'Groove', 'Dynamics': 'Dynamique', 'Tightness': 'Précision',
    '{lane} pattern': 'Motif de {lane}', '{lane}, step {step}, value {value}': '{lane}, pas {step}, valeur {value}',
    '{lane} · Step {step} · {value}': '{lane} · Pas {step} · {value}',
    'Performance Lab': 'Atelier d’interprétation', '05 / PERFORMANCE LAB': '05 / ATELIER D’INTERPRÉTATION',
    'Edit the real pattern, not a visual simulation.': 'Modifiez directement le motif réellement joué.',
    'Voice leading': 'Conduite des voix', 'Musician step patterns': 'Motifs des musiciens par pas',
    'Step height sets velocity. Pitched parts follow each bar’s chord; choose arpeggios in Band, then Generate. The harmony lane is a reference: edit chords in Song Architect. Play runs the arrangement.': 'La hauteur des pas règle la vélocité. Les parties mélodiques suivent l’accord de chaque mesure ; choisissez les arpèges dans Groupe, puis Générer. La piste d’harmonie sert de repère : modifiez les accords dans l’architecte musical. Lire lance l’arrangement.',
    'Master volume': 'Volume général', 'Output trim': 'Gain de sortie', 'Stereo width': 'Largeur stéréo',
    'Master tone': 'Timbre général', 'Bus compression': 'Compression du bus', 'Bus saturation': 'Saturation du bus', 'Limiter': 'Limiteur',
    'Reverb return': 'Retour de réverbération', 'Delay return': 'Retour de délai', 'Delay time': 'Temps du délai',
    'Delay feedback': 'Réinjection du délai', 'Chorus': 'Chorus', '{musician} · internal tone': '{musician} · timbre interne',
    'Studio Bridge mixer': 'Console de mixage', '07 / STUDIO BRIDGE / MIXER': '07 / STUDIO / MIXAGE',
    'The six musician channels remain available below. Sends feed shared stereo effects.': 'Les six tranches des musiciens restent accessibles en dessous. Les envois alimentent des effets stéréo partagés.',
    'Master bus': 'Bus général', 'MASTER BUS': 'BUS GÉNÉRAL', 'Space and motion': 'Espace et mouvement',
    'SPACE & MOTION': 'ESPACE ET MOUVEMENT', 'SELECTED MUSICIAN': 'MUSICIEN SÉLECTIONNÉ',
    '{musician} source': 'Source de {musician}', 'Musical engine settings': 'Réglages du moteur musical',
    '08 / SETTINGS / MUSICAL ENGINE': '08 / RÉGLAGES / MOTEUR MUSICAL',
    'A self-contained, deterministic virtual ensemble. No online generation.': 'Un groupe virtuel autonome et déterministe. Aucune génération en ligne.',
    'Arrangement settings': 'Réglages de l’arrangement', 'ARRANGEMENT': 'ARRANGEMENT', 'Arrangement seed': 'Graine de l’arrangement',
    'Global transpose': 'Transposition globale', 'Smooth voice leading': 'Conduite fluide des voix',
    'Band enabled': 'Groupe activé', 'Also send local parts': 'Envoyer aussi les parties locales',
    'Playback and musician routing': 'Lecture et routage des musiciens', 'PLAYBACK & STATE': 'LECTURE ET ÉTAT',
    'Real instruments. Real musical parts.': 'De vrais instruments. De vraies parties musicales.',
    'Press Play in the standalone app or browser preview; ARRANGIA in a DAW follows its transport. The Band switch silences accompaniment without moving the playhead. Each musician can use an internal synth or one hosted instrument in the native app.': 'Appuyez sur Lire dans l’application autonome ou l’aperçu navigateur ; dans un DAW, ARRANGIA suit son transport. Le bouton Groupe coupe l’accompagnement sans déplacer la tête de lecture. Dans l’application native, chaque musicien peut utiliser une synthèse interne ou un instrument hébergé.',
    'EXTERNAL MIDI / MUSICIAN ROUTING': 'MIDI EXTERNE / ROUTAGE DES MUSICIENS',
    'Local instrument uses the internal synth or the plug-in chosen with Load a plug-in… on that musician’s strip. MIDI to DAW keeps the local instrument silent; Local + MIDI uses both paths. DAW MIDI channel affects external output; a hosted instrument receives its own part on channel 1. Installed VST3 and AU instruments can be loaded in the native ARRANGIA app or plug-in.': 'Instrument local utilise la synthèse interne ou le plugin choisi avec Charger un plug-in… sur la tranche du musicien. MIDI vers le DAW coupe l’instrument local ; Local + MIDI utilise les deux chemins. Le canal MIDI du DAW concerne la sortie externe ; un instrument hébergé reçoit sa partie sur le canal 1. Les instruments VST3 et AU installés se chargent dans l’application ou le plugin ARRANGIA natif.',
    'SESSION STATE': 'ÉTAT DE LA SESSION',
    'Export arrangement and mixer settings as JSON, or export a MIDI file with one track per musician. Hosted plug-in states belong to the native host project and are not included in JSON exports or arrangement snapshots.': 'Exportez l’arrangement et le mixage en JSON, ou un fichier MIDI avec une piste par musicien. Les états des plugins hébergés sont enregistrés dans le projet de l’hôte natif ; ils ne sont pas inclus dans les exports JSON ni dans les sauvegardes d’arrangement.',
    'Export session': 'Exporter la session', 'Import session': 'Importer une session', 'Export MIDI': 'Exporter le MIDI',
    'Internal': 'Interne', 'External MIDI': 'MIDI externe', 'Both / Layer': 'Les deux / Superposition',
    'Local instrument': 'Instrument local', 'MIDI to DAW': 'MIDI vers le DAW', 'Local + MIDI to DAW': 'Local + MIDI vers le DAW',
    'Loading': 'Chargement', 'Bypassed': 'Désactivé', 'Ready': 'Prêt', 'Missing': 'Absent', 'Error': 'Erreur', 'Unavailable': 'Indisponible',
    'Plugin…': 'Plugin…', 'Internal instrument': 'Instrument interne', 'Hosted instrument': 'Instrument hébergé',
    'Choose plug-in for {musician}': 'Choisir un plugin pour {musician}',
    'Internal synth only. Remove the hosted plug-in to use these controls.': 'Synthèse interne uniquement. Retirez le plugin hébergé pour utiliser ces réglages.',
    'Open the native ARRANGIA app or plug-in to use installed VST3 and Audio Unit instruments. This browser cannot scan, load or open native plug-ins.': 'Ouvrez l’application ou le plugin ARRANGIA natif pour utiliser les instruments VST3 et Audio Unit installés. Ce navigateur ne peut pas analyser, charger ni ouvrir des plugins natifs.',
    'Waiting for the native instrument host. Refresh to request its current status.': 'En attente de l’hôte d’instruments natif. Actualisez pour demander son état actuel.',
    'Manufacturer not reported': 'Fabricant non renseigné', '04 / INSTRUMENT HOST': '04 / HÔTE D’INSTRUMENTS',
    '{musician} · Plug-in instrument': '{musician} · Instrument plugin', 'Plug-in instrument': 'Instrument plugin',
    'Close plug-in chooser': 'Fermer le sélecteur de plugins',
    'Your musician’s part, played by your instrument. One plug-in per musician.': 'La partie de votre musicien, jouée par votre instrument. Un plugin par musicien.',
    'Current instrument': 'Instrument actuel', 'CURRENT INSTRUMENT': 'INSTRUMENT ACTUEL', 'Native plug-in': 'Plugin natif',
    'ARRANGIA internal synth': 'Synthèse interne ARRANGIA',
    'The saved instrument is not available on this computer. Install it and scan again, choose a replacement, or return to the internal instrument.': 'L’instrument sauvegardé est absent de cet ordinateur. Installez-le puis relancez l’analyse, choisissez un remplaçant ou revenez à l’instrument interne.',
    'The hosted instrument is silent while bypassed. MIDI sent to the DAW remains independent.': 'L’instrument hébergé reste silencieux lorsqu’il est désactivé. Le MIDI envoyé au DAW reste indépendant.',
    'Open editor': 'Ouvrir l’éditeur', 'Enable plug-in': 'Activer le plugin', 'Bypass plug-in': 'Désactiver le plugin',
    'Use internal instrument': 'Utiliser l’instrument interne',
    'MIDI goes to the DAW. The local instrument is silent and stays loaded.': 'Le MIDI est envoyé au DAW. L’instrument local reste chargé et silencieux.',
    'The local instrument plays and MIDI is also sent to the DAW.': 'L’instrument local joue et le MIDI est aussi envoyé au DAW.',
    'The internal synth or loaded plug-in plays this musician.': 'La synthèse interne ou le plugin chargé joue la partie de ce musicien.',
    'Native hosting required': 'Hébergement natif requis', 'Installed plug-in instruments': 'Instruments plugins installés',
    'INSTALLED INSTRUMENTS': 'INSTRUMENTS INSTALLÉS', 'Scanning installed plug-ins…': 'Analyse des plugins installés…',
    '{count} instruments': '{count} instruments', 'Native catalog unavailable': 'Catalogue natif indisponible',
    'Search name or manufacturer…': 'Rechercher un nom ou un fabricant…', 'Search installed instruments': 'Rechercher un instrument installé',
    'Plug-in format': 'Format du plugin', 'All formats': 'Tous les formats', 'Scan installed': 'Analyser les plugins', 'Browse…': 'Parcourir…',
    'Refresh native plug-in status': 'Actualiser l’état des plugins natifs', 'Installed instruments': 'Instruments installés',
    'Scanning… Instruments appear here when the native scan completes.': 'Analyse en cours… Les instruments apparaîtront ici à la fin de l’analyse native.',
    'The installed instrument list is available in native ARRANGIA.': 'La liste des instruments installés est disponible dans ARRANGIA natif.',
    'No matching instruments. Try another name or format.': 'Aucun instrument ne correspond. Essayez un autre nom ou format.',
    'No instruments in the catalog yet. Scan installed plug-ins or browse to a VST3 instrument.': 'Le catalogue est vide. Analysez les plugins installés ou sélectionnez un instrument VST3.',
    'Showing the first 250 matches. Refine the search to find another instrument.': 'Les 250 premiers résultats sont affichés. Affinez la recherche pour trouver un autre instrument.',
    'Select an installed instrument to load it.': 'Sélectionnez un instrument installé pour le charger.',
    'Loading selects Local instrument. Plug-in states are saved in your DAW project or standalone Options → Save current state…, not in arrangement snapshots or JSON exports.': 'Le chargement sélectionne Instrument local. Les états des plugins sont enregistrés dans votre projet DAW ou, en autonome, via Options → Save current state… ; ils ne figurent pas dans les sauvegardes d’arrangement ni dans les exports JSON.',
    'Loading…': 'Chargement…', 'Replace instrument': 'Remplacer l’instrument', 'Load instrument': 'Charger l’instrument',
    'Load a plug-in…': 'Charger un plug-in…', 'Change plug-in…': 'Changer de plug-in…',
    'Load an external instrument': 'Charger un instrument externe', 'Musician to replace': 'Musicien à remplacer',
    'How to load a plug-in': 'Comment charger un plug-in',
    'Scan your installed instruments': 'Analysez vos instruments installés',
    'Select an instrument in the list': 'Sélectionnez un instrument dans la liste',
    'Click Load into the musician': 'Cliquez sur Charger pour le musicien choisi',
    'Load into {musician}': 'Charger pour {musician}',
    'Scan plug-ins': 'Analyser les plug-ins', 'Choose a file or folder…': 'Choisir un fichier ou un dossier…',
    'Cancel scan': 'Annuler l’analyse',
    'Cancellation takes effect after the current plug-in finishes.': 'L’annulation prend effet après la fin de l’analyse du plug-in en cours.',
    'Plug-in manufacturer': 'Fabricant du plug-in', 'All manufacturers': 'Tous les fabricants',
    'Finding plug-ins…': 'Recherche des plug-ins…', 'Analysing plug-ins…': 'Analyse des plug-ins…',
    'Scan cancelled': 'Analyse annulée', 'Scan complete': 'Analyse terminée',
    '{done} / {total} checked · {accepted} accepted · {rejected} refused': '{done} / {total} analysés · {accepted} acceptés · {rejected} refusés',
    'Plug-in scan progress': 'Progression de l’analyse des plug-ins',
    'Scan details': 'Détails de l’analyse', 'Scan details ({count})': 'Détails de l’analyse ({count})',
    'ARRANGIA architecture': 'Architecture d’ARRANGIA', 'Not reported': 'Non renseignée',
    'Searched locations': 'Emplacements analysés', 'No locations scanned in this session.': 'Aucun emplacement n’a été analysé dans cette session.',
    'Refused plug-ins and scan messages': 'Plug-ins refusés et messages d’analyse',
    'No scan errors reported.': 'Aucune erreur d’analyse signalée.', '{count} older messages omitted.': '{count} anciens messages masqués.',
    'Save diagnostic report…': 'Enregistrer le rapport de diagnostic…',
    'The instrument catalogue is saved on this computer.': 'Le catalogue d’instruments est enregistré sur cet ordinateur.',
    'The catalogue is saved after a successful scan.': 'Le catalogue est enregistré après une analyse réussie.',
    'Scanning… Instruments appear here as they are found.': 'Analyse en cours… Les instruments apparaissent ici au fur et à mesure.',
    'No matching instruments. Try another name, manufacturer or format.': 'Aucun instrument ne correspond. Essayez un autre nom, fabricant ou format.',
    'Start with Scan plug-ins. You can also choose a VST3 file, an AU component or a folder.': 'Commencez par Analyser les plug-ins. Vous pouvez aussi choisir un fichier VST3, un composant AU ou un dossier.',
    'No plug-in scan is running.': 'Aucune analyse des plug-ins n’est en cours.',
    'Unknown plug-in command.': 'Commande de plugin inconnue.',
    'VST3 and Audio Unit instruments require the native ARRANGIA app or plug-in.': 'Les instruments VST3 et Audio Unit nécessitent l’application ou le plugin ARRANGIA natif.',
    'Instrument hosting is unavailable in this native build.': 'L’hébergement d’instruments est indisponible dans cette version native.',
    'Waiting for the native instrument host.': 'En attente de l’hôte d’instruments natif.',
    'Choose one of the six musicians.': 'Choisissez l’un des six musiciens.',
    'Choose an instrument from the installed plug-in list.': 'Choisissez un instrument dans la liste des plugins installés.',
    'This instrument is still loading.': 'Cet instrument est encore en cours de chargement.',
    'This instrument does not have an available editor.': 'Cet instrument ne dispose pas d’un éditeur accessible.',
    'This musician already uses the internal instrument.': 'Ce musicien utilise déjà l’instrument interne.',
    'Load an instrument before changing bypass.': 'Chargez un instrument avant de modifier sa désactivation.',
    'Invalid bypass value.': 'Valeur de désactivation invalide.', 'A plug-in scan is already running.': 'Une analyse des plugins est déjà en cours.',
    'The native host is not ready yet.': 'L’hôte natif n’est pas encore prêt.',
    'The native plug-in command could not be sent.': 'La commande du plugin natif n’a pas pu être envoyée.',
    'The native instrument returned an unknown status.': 'L’instrument natif a renvoyé un état inconnu.',
    'The native operation could not be completed.': 'L’opération native n’a pas pu être effectuée.',
    'Unable to restore the native session: {error}': 'Impossible de restaurer la session native : {error}',
    'Choose a valid ARRANGIA musician.': 'Choisissez un musicien ARRANGIA valide.',
    'Choose an instrument from the plug-in list.': 'Choisissez un instrument dans la liste des plugins.',
    'Invalid plug-in bypass value.': 'Valeur de désactivation du plugin invalide.', 'Unknown hosted instrument command.': 'Commande d’instrument hébergé inconnue.',
    'Close the current file dialog first.': 'Fermez d’abord la boîte de dialogue de fichier ouverte.',
    'The requested export is invalid or too large.': 'L’export demandé est invalide ou trop volumineux.',
    'The export contains no valid data.': 'L’export ne contient aucune donnée valide.',
    'The file could not be saved to that location.': 'Le fichier n’a pas pu être enregistré à cet emplacement.',
    'The native message loop is unavailable.': 'La boucle de messages native est indisponible.',
    'An instrument failed while releasing its audio resources.': 'Un instrument a échoué lors de la libération de ses ressources audio.',
    'The instrument failed while releasing its audio resources.': 'L’instrument a échoué lors de la libération de ses ressources audio.',
    'The instrument failed while preparing its audio engine.': 'L’instrument a échoué lors de la préparation de son moteur audio.',
    'An instrument scan is already running.': 'Une analyse des instruments est déjà en cours.',
    'ARRANGIA cannot host itself.': 'ARRANGIA ne peut pas s’héberger lui-même.', 'The selected plug-in file is missing.': 'Le fichier du plugin sélectionné est introuvable.',
    'No compatible VST3 or Audio Unit instrument files were found.': 'Aucun fichier d’instrument VST3 ou Audio Unit compatible n’a été trouvé.',
    'This instrument is missing or its plug-in format is unavailable on this system.': 'Cet instrument est absent ou son format de plugin n’est pas disponible sur ce système.',
    'The instrument could not be loaded.': 'L’instrument n’a pas pu être chargé.',
    'This plug-in is not an allowed external instrument.': 'Ce plugin n’est pas un instrument externe autorisé.',
    'The instrument must accept MIDI and support mono or stereo output.': 'L’instrument doit accepter le MIDI et proposer une sortie mono ou stéréo.',
    'The instrument latency exceeds the 65536-sample hosting limit.': 'La latence de l’instrument dépasse la limite d’hébergement de 65 536 échantillons.',
    'The instrument failed while restoring or preparing its audio engine.': 'L’instrument a échoué lors de la restauration ou de la préparation de son moteur audio.',
    'Choose an instrument from the scanned catalogue; arbitrary plug-in paths are not accepted.': 'Choisissez un instrument du catalogue analysé ; les chemins de plugins arbitraires ne sont pas acceptés.',
    'An instrument state exceeds 32 MiB. The previous complete project state must be retained.': 'L’état d’un instrument dépasse 32 Mio. Le dernier état complet du projet est conservé.',
    'An instrument could not save its state. The previous complete project state must be retained.': 'Un instrument n’a pas pu enregistrer son état. Le dernier état complet du projet est conservé.',
    'The hosted-instrument state is invalid.': 'L’état des instruments hébergés est invalide.',
    'The hosted-instrument state has an invalid or repeated slot.': 'L’état des instruments hébergés contient un emplacement invalide ou répété.',
    'The hosted-instrument state exceeds the allowed size.': 'L’état des instruments hébergés dépasse la taille autorisée.',
    'The saved instrument description is invalid.': 'La description de l’instrument sauvegardé est invalide.',
    'The saved instrument state is invalid or exceeds 32 MiB.': 'L’état de l’instrument sauvegardé est invalide ou dépasse 32 Mio.',
    'The instrument failed during audio processing.': 'L’instrument a échoué pendant le traitement audio.',
    'The saved instrument catalogue could not be read. Scan installed instruments again.': 'Le catalogue d’instruments enregistré n’a pas pu être lu. Relancez l’analyse des instruments installés.',
    'The instrument catalogue could not be saved. Check access to the ARRANGIA settings folder.': 'Le catalogue d’instruments n’a pas pu être enregistré. Vérifiez l’accès au dossier des réglages d’ARRANGIA.',
    'Choose French or English for the interface.': 'Choisissez le français ou l’anglais pour l’interface.',
    'The interface language could not be saved. Check access to the ARRANGIA settings folder.': 'La langue de l’interface n’a pas pu être enregistrée. Vérifiez l’accès au dossier des réglages d’ARRANGIA.',
    'This plug-in is an audio effect, not a MIDI instrument.': 'Ce plug-in est un effet audio et ne peut pas jouer une partie MIDI.',
    'The scan reached the plug-in limit. Choose a smaller folder.': 'L’analyse a atteint la limite de plug-ins. Choisissez un dossier plus petit.',
    'The scan reached the folder limit. Choose a smaller folder.': 'L’analyse a atteint la limite de dossiers. Choisissez un dossier plus petit.',
    'The selected plug-in file or folder is missing.': 'Le fichier ou dossier de plug-in sélectionné est introuvable.',
    'Select an installed VST3 or Audio Unit plug-in, or a folder containing them.': 'Sélectionnez un plug-in VST3 ou Audio Unit installé, ou un dossier qui en contient.',
    'The native scan returned no instrument description. Check the plug-in installation and architecture.': 'L’analyse native n’a renvoyé aucune description d’instrument. Vérifiez l’installation et l’architecture du plug-in.',
    'The plug-in scanner raised a native exception.': 'L’analyse du plug-in a déclenché une exception native.',
    'The instrument could not be loaded. Check its architecture, installation and licence.': 'L’instrument n’a pas pu être chargé. Vérifiez son architecture, son installation et sa licence.',
    'The instrument must accept MIDI and provide a mono or stereo main output.': 'L’instrument doit accepter le MIDI et fournir une sortie principale mono ou stéréo.',
    'The instrument changed its audio buses. Reload it to use the new layout.': 'L’instrument a modifié ses bus audio. Rechargez-le pour utiliser la nouvelle configuration.',
    'MIDI input: {midi}; main output: {main}; total output: {total}': 'Entrée MIDI : {midi} ; sortie principale : {main} ; sorties totales : {total}',
    'yes': 'oui', 'no': 'non',
    'The browser audio preview could not start.': 'L’aperçu audio du navigateur n’a pas pu démarrer.',
    'A native engine is connected; use its transport.': 'Un moteur natif est connecté ; utilisez son transport.',
    'Web Audio is not available in this browser.': 'Web Audio n’est pas disponible dans ce navigateur.',
    'Audio was suspended. Press Play to resume the preview.': 'L’audio a été suspendu. Appuyez sur Lire pour reprendre l’aperçu.',
    'The audio context is not running.': 'Le moteur audio du navigateur n’est pas actif.',
    'This preview has been disposed.': 'Cet aperçu a été fermé.',
    'Offline audio rendering is not available in this browser.': 'Le rendu audio hors ligne est indisponible dans ce navigateur.',
    'Expected a finite numeric value.': 'Une valeur numérique finie est attendue.', 'Expected an on/off value.': 'Une valeur activé/désactivé est attendue.',
    'Expected text.': 'Un texte est attendu.', 'The value cannot be empty.': 'La valeur ne peut pas être vide.',
    'Expected a state object.': 'Un objet d’état est attendu.', 'The session must be an object.': 'La session doit être un objet.',
    'This session version is not supported.': 'Cette version de session n’est pas prise en charge.', 'Invalid musical key.': 'Tonalité invalide.',
    'A session must contain between 1 and 64 bars.': 'Une session doit contenir entre 1 et 64 mesures.',
    'Invalid musician controls.': 'Réglages des musiciens invalides.', 'Invalid pattern data.': 'Données de motif invalides.',
    'Each pattern lane must contain exactly 16 steps.': 'Chaque piste de motif doit contenir exactement 16 pas.',
    'Invalid snapshots.': 'Sauvegardes invalides.', 'Invalid snapshot.': 'Sauvegarde invalide.',
    'A maximum of 100 personal snapshots is supported.': 'Le nombre de sauvegardes personnelles est limité à 100.',
    'This file is not a complete ARRANGIA session export.': 'Ce fichier n’est pas un export complet de session ARRANGIA.',
    'Invalid parameter path.': 'Chemin de paramètre invalide.', 'Unknown style.': 'Style inconnu.', 'Unknown session.': 'Session inconnue.',
    '100 snapshots already saved. Export a session before removing an older snapshot.': '100 sauvegardes sont déjà enregistrées. Exportez une session avant de supprimer une ancienne sauvegarde.',
    'Chord not recognised: {chord}': 'Accord non reconnu : {chord}', 'Invalid bar {bar}.': 'Mesure {bar} invalide.',
    'Unknown parameter: {path}': 'Paramètre inconnu : {path}', 'Invalid musician: {musician}': 'Musicien invalide : {musician}',
    'The score does not match the arrangement length.': 'La partition ne correspond pas à la longueur de l’arrangement.',
    'An ARRANGIA command must be an object.': 'Une commande ARRANGIA doit être un objet.',
    'The session must be an ARRANGIA version 1 object.': 'La session doit être un objet ARRANGIA de version 1.',
    'An arrangement must contain between 1 and 64 bars.': 'Un arrangement doit contenir entre 1 et 64 mesures.',
    'The session contains no musician settings.': 'La session ne contient aucun réglage de musicien.',
    'The session is missing musician {musician}.': 'Le musicien {musician} est absent de la session.',
    'The session contains an invalid chord bar.': 'La session contient une mesure d’accord invalide.',
    'The session exceeds the eight-megabyte state limit.': 'La session dépasse la limite d’état de huit mégaoctets.',
    'The native score must be version 1.': 'La partition native doit être de version 1.',
    'The native score exceeds the eight-megabyte state limit.': 'La partition native dépasse la limite d’état de huit mégaoctets.',
    'The native score has invalid timing or bar count.': 'La partition native présente un rythme ou un nombre de mesures invalide.',
    'The native score time signature does not match its bar length.': 'La signature rythmique de la partition native ne correspond pas à la longueur des mesures.',
    'A native score bar has invalid musicians or too many events.': 'Une mesure de la partition native contient des musiciens invalides ou trop d’événements.',
    'A section musician mask must contain six booleans.': 'L’état des musiciens d’une section doit contenir six valeurs activé/désactivé.',
    'The native score exceeds its 32768-note limit.': 'La partition native dépasse sa limite de 32 768 notes.',
    'A native score event has invalid note, duration, or velocity.': 'Un événement de la partition native contient une note, une durée ou une vélocité invalide.',
    'The ARRANGIA score scheduler is not loaded.': 'Le séquenceur de partition ARRANGIA n’est pas chargé.',
    'The score scheduler returned an invalid bar.': 'Le séquenceur de partition a renvoyé une mesure invalide.',
    'An ARRANGIA session with 1–64 bars is required.': 'Une session ARRANGIA de 1 à 64 mesures est requise.'
  };
  Object.assign(dictionaries.fr, fr);
  Object.keys(fr).forEach(key => { dictionaries.en[key] = key; });

  const labels = {
    musicians: { Drums: 'Batterie', Bass: 'Basse', Piano: 'Piano', Guitar: 'Guitare', Organ: 'Orgue', Lead: 'Soliste' },
    roles: { DRUMMER: 'BATTEUR', 'BASS PLAYER': 'BASSISTE', PIANIST: 'PIANISTE', GUITARIST: 'GUITARISTE', 'ORGAN / KEYS': 'ORGUE / CLAVIERS', SOLOIST: 'SOLISTE' },
    genres: { Jazz: 'Jazz', Blues: 'Blues', Rock: 'Rock', Pop: 'Pop', Funk: 'Funk', 'Soul / R&B': 'Soul / R&B', Latin: 'Latin', Electronic: 'Électronique', 'Hip-Hop': 'Hip-hop', 'Cinematic / Ambient': 'Cinématique / Ambient' },
    moods: { Warm: 'Chaleureux', Intimate: 'Intime', Energetic: 'Énergique', Elegant: 'Élégant', Open: 'Ouvert', Raw: 'Brut', Reflective: 'Méditatif', Driving: 'Entraînant', Epic: 'Épique', Bright: 'Lumineux', Tight: 'Précis', Dry: 'Sec', Uplifting: 'Exaltant', Smooth: 'Doux', Dramatic: 'Dramatique', Airy: 'Aérien', Deep: 'Profond', 'Laid-back': 'Détendu', Flowing: 'Fluide' },
    sections: { INTRO: 'INTRO', VERSE: 'COUPLET', 'PRE-CHORUS': 'PRÉ-REFRAIN', CHORUS: 'REFRAIN', BRIDGE: 'PONT', SOLO: 'SOLO', BREAKDOWN: 'INTERLUDE', OUTRO: 'OUTRO' },
    patterns: { Core: 'Principal', Sparse: 'Épuré', Syncopated: 'Syncopé', Arpeggio: 'Arpège', Walking: 'Basse marchante', 'Broken chords': 'Accords brisés' },
    registers: { Natural: 'Naturel', Low: 'Grave', High: 'Aigu', Wide: 'Étendu' },
    sources: { Internal: 'Interne', 'External MIDI': 'MIDI externe', 'Both / Layer': 'Les deux / Superposition', 'Local instrument': 'Instrument local', 'MIDI to DAW': 'MIDI vers le DAW', 'Local + MIDI to DAW': 'Local + MIDI vers le DAW' },
    factorygroups: { 'All sessions': 'Toutes les sessions', Initialization: 'Initialisation', 'Jazz Sessions': 'Sessions jazz', 'Blues Club': 'Club blues', 'Classic Rock': 'Rock classique', 'Modern Pop': 'Pop moderne', 'Funk Groove': 'Grooves funk', 'Soul Sessions': 'Sessions soul', 'Latin Rhythms': 'Rythmes latins', 'Electronic Production': 'Production électronique', 'Hip-Hop Grooves': 'Grooves hip-hop', 'Cinematic Atmospheres': 'Ambiances cinématiques', 'My snapshots': 'Mes sauvegardes' },
    lanes: { KICK: 'GROSSE CAISSE', SNARE: 'CAISSE CLAIRE', 'CLOSED HAT': 'CHARLEY FERMÉ', 'OPEN HAT': 'CHARLEY OUVERT', CLAP: 'CLAQUEMENT', TOM: 'TOM', CYMBAL: 'CYMBALE', 'BASS · CHORD': 'BASSE · ACCORD', 'PIANO · CHORD': 'PIANO · ACCORD', 'GUITAR · CHORD': 'GUITARE · ACCORD', 'ORGAN · CHORD': 'ORGUE · ACCORD', 'LEAD · PHRASE': 'SOLISTE · PHRASE', HARMONY: 'HARMONIE' },
    tones: {
      'Studio Acoustic': 'Acoustique studio', 'Brush Kit': 'Kit aux balais', 'Vintage Dry': 'Vintage sec', 'Modern Punch': 'Impact moderne', 'Analog Electronic': 'Électronique analogique', 'Lo-Fi Dust': 'Grain lo-fi',
      Finger: 'Aux doigts', 'Upright-inspired': 'Esprit contrebasse', Fretless: 'Sans frettes', Pick: 'Au médiator', Slap: 'Slap', 'Analog Sub': 'Sub analogique',
      'Concert Grand-inspired': 'Esprit piano de concert', 'Studio Upright-inspired': 'Esprit piano droit', 'Warm Electric': 'Électrique chaleureux', 'Tine Electric': 'Électrique à lamelles', 'Felt-inspired': 'Esprit piano feutré', 'Bright Keys': 'Clavier brillant',
      'Steel String-inspired': 'Esprit cordes acier', 'Nylon String-inspired': 'Esprit cordes nylon', 'Clean Electric': 'Électrique claire', 'Muted Rhythm': 'Rythmique étouffée', 'Warm Jazz': 'Jazz chaleureux', 'Driven Electric': 'Électrique saturée',
      Gospel: 'Gospel', 'Jazz Drawbars': 'Tirettes jazz', 'Soul Rotary': 'Soul rotatif', 'Soft Harmonics': 'Harmoniques douces', 'Bright Rock': 'Rock brillant', 'Warm Pad': 'Nappe chaleureuse',
      'Warm Analog': 'Analogique chaleureux', 'Sine Flute': 'Flûte sinusoïdale', 'Triangle Reed': 'Anche triangulaire', 'Soft Pulse': 'Impulsion douce', 'Bright Saw': 'Dent de scie brillante', 'Copper Bell': 'Cloche cuivrée'
    },
    progressions: {
      'Pop foundation — C · Am · F · G': 'Base pop — C · Am · F · G',
      'Open road — G · D · Em · C': 'Route ouverte — G · D · Em · C',
      'Minor colours — Am · F · C · G': 'Couleurs mineures — Am · F · C · G',
      'Jazz turnaround — Dm7 · G7 · Cmaj7 · A7': 'Cadence jazz — Dm7 · G7 · Cmaj7 · A7',
      'Minor jazz — Dm7b5 · G7 · Cm9 · Abmaj7': 'Jazz mineur — Dm7b5 · G7 · Cm9 · Abmaj7',
      'Twelve-bar blues in C': 'Blues en C sur douze mesures',
      'Soul colours — Fmaj7 · Am7 · Dm7 · Bbmaj7': 'Couleurs soul — Fmaj7 · Am7 · Dm7 · Bbmaj7',
      'Funk pocket — Em9 · A13 · Em9 · B7': 'Assise funk — Em9 · A13 · Em9 · B7',
      'Bossa movement — Dmaj7 · Bm7 · Em9 · A13': 'Mouvement bossa — Dmaj7 · Bm7 · Em9 · A13',
      'Cinematic space — Cadd9 · Em7 · Am9 · Fmaj7': 'Espace cinématique — Cadd9 · Em7 · Am9 · Fmaj7',
      'Suspended horizon — Dsus2 · G · Bm7 · Asus4': 'Horizon suspendu — Dsus2 · G · Bm7 · Asus4',
      'Descending bass — C · G/B · Am · F/A': 'Basse descendante — C · G/B · Am · F/A'
    }
  };
  Object.values(labels).forEach(group => Object.entries(group).forEach(([key, value]) => {
    if (!own(dictionaries.fr, key)) dictionaries.fr[key] = value;
    if (!own(dictionaries.en, key)) dictionaries.en[key] = key;
  }));

  const styleDescriptions = {
    'velvet-swing': 'Basse marchante à la noire, ride légère et accompagnement aéré en accords de septième.',
    'after-hours': 'Accents discrets aux balais, basse ronde et claviers espacés pour une ambiance nocturne.',
    'copper-bebop': 'Basse mobile sur les notes des accords, piano à contretemps et courtes réponses du soliste.',
    'three-in-copper': 'Valse jazz à trois temps, accords brisés et basse flottante.',
    'modern-lines': 'Syncopes anguleuses, voicings ouverts et pulsation moderne retenue.',
    'lantern-shuffle': 'Shuffle roulant, basse bien ancrée et phrases blues qui se répondent.',
    'midnight-twelve': 'Mouvement lent en triolets, orgue doux et espace harmonique généreux.',
    'delta-road': 'Caisse claire sèche, basse alternée et courtes réponses de guitare.',
    'riverside-slow': 'Blues binaire détendu, avec une section rythmique ronde et posée.',
    'rust-and-copper': 'Basse boogie entraînante et accents de piano brillants sur un shuffle solide.',
    'copper-highway': 'Pulsations de guitare ouvertes, basse régulière en croches et caisse claire affirmée.',
    'open-road': 'Accords amples et rythme naturel pour une chanson aérée.',
    'broken-amp': 'Accents courts et incisifs, avec une section rythmique directe et précise.',
    'velvet-stadium': 'Batterie ample en demi-temps, harmonies tenues et réponses mélodiques progressives.',
    afterglow: 'Figure de guitare fluide à six temps, soutenue par de longues voix de clavier.',
    'copper-pop': 'Caisse claire nette, basse ronde et claviers imbriqués pour une chanson immédiate.',
    'city-lights': 'Accords répétés brillants et basse dansante sur une batterie précise.',
    'paper-hearts': 'Motifs doux d’inspiration acoustique et claviers chaleureux et discrets.',
    'golden-hour': 'Syncopes rondes, guitare douce et dialogue mélodique simple.',
    'northern-sky': 'Ballade au piano balancée, percussions retenues et longues phrases.',
    'pocket-theory': 'Basse calée sur la grosse caisse, guitare brève et ponctuations de clavier espacées.',
    'syncopated-city': 'Dialogue en doubles croches et réponses courtes et percutantes du groupe.',
    'brass-steps': 'Accents rythmiques à l’unisson et basse rebondissante riche en octaves.',
    'tight-corner': 'Batterie minimale, guitare étouffée et assise profonde et sobre.',
    'electric-avenue': 'Basse en mouvement et claviers aux syncopes nettes sur toute la mesure.',
    'velvet-soul': 'Basse patiente, claviers électriques ronds et accents de batterie doux.',
    'sunday-gospel': 'Harmonies d’orgue roulantes et réponses expressives du piano à six temps.',
    'after-midnight': 'Contretemps espacés, basse profonde et voix de clavier légèrement superposées.',
    'amber-randb': 'Pulsation moderne syncopée, guitare douce et basse mélodique.',
    'slow-flame': 'Groove lent et aéré, avec des relances délicates et un orgue tenu.',
    'rio-in-copper': 'Anticipations vives de la basse et figures de guitare autour d’une percussion légère.',
    'bossa-terrace': 'Dialogue discret entre basse et guitare d’inspiration bossa, avec des claviers chaleureux.',
    'havana-steps': 'Accents syncopés imbriqués et motifs de piano répétés.',
    'desert-tango': 'Accents graves marqués, accords brefs et espace mélodique délibéré.',
    'coastal-samba': 'Subdivisions rapides et légères, avec une basse pleine de rebond.',
    'night-circuit': 'Grosse caisse à chaque temps, pulsations de basse courtes et claviers répétés.',
    'analog-horizon': 'Batterie électronique lente, synthés ronds et espace ouvert.',
    'neon-pulse': 'Subdivisions insistantes et mouvement harmonique en arpèges brillants.',
    'glass-motion': 'Motifs délicatement décalés et accents électroniques nets et retenus.',
    'deep-current': 'Pulsation grave et régulière, fragments d’accords minimaux et large image stéréo.',
    'dusty-pocket': 'Charley doux et swingué, phrase de basse ronde et réponses de piano espacées.',
    'low-orbit': 'Espace en demi-temps, percussions retenues et notes graves tenues.',
    'midnight-tape': 'Caisse claire légèrement décalée, claviers chaleureux et courtes textures de guitare.',
    'broken-gold': 'Groupes d’accents irréguliers, basse précise et fragments harmoniques brefs.',
    'skyline-beats': 'Rythme syncopé qui avance, avec une accroche mélodique ouverte.',
    'dawn-ensemble': 'Longs arcs harmoniques, entrées de piano douces et percussions à peine marquées.',
    'quiet-constellation': 'Claviers flottants à trois temps et petits motifs mélodiques espacés avec soin.',
    'tidal-memory': 'Flux et reflux lents à six temps, avec des harmonies chaleureuses tenues.',
    'copper-horizon': 'Pulsation à cinq temps, basse de plus en plus mobile et accords amples.',
    'last-light': 'Gestes de fin de phrase espacés et ensemble doux et posé.'
  };

  function interpolate(text, params) {
    return String(text).replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (match, key) =>
      params && own(params, key) ? String(params[key]) : match);
  }
  function readLanguage() {
    try { const saved = global.localStorage?.getItem(STORAGE_KEY); return saved === 'en' || saved === 'fr' ? saved : 'fr'; }
    catch (_) { return 'fr'; }
  }
  let language = readLanguage();
  function updateDocument() {
    if (global.document?.documentElement) global.document.documentElement.lang = language;
  }
  function setLanguage(next, options = {}) {
    if (next !== 'fr' && next !== 'en') return false;
    const previous = language;
    language = next;
    if (options.persist !== false) {
      try { global.localStorage?.setItem(STORAGE_KEY, next); } catch (_) { /* Private mode: keep the choice in memory. */ }
    }
    updateDocument();
    if (previous !== next) {
      const detail = Object.freeze({ language, previous });
      listeners.forEach(listener => listener(detail));
      if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
        global.dispatchEvent(new global.CustomEvent('arrangia:language', { detail }));
      }
    }
    return true;
  }
  function t(key, params = {}, fallback = key) {
    const text = own(dictionaries[language], key) ? dictionaries[language][key]
      : own(dictionaries.en, key) ? dictionaries.en[key] : fallback;
    return interpolate(text, params);
  }
  function register(collection) {
    if (!collection || typeof collection !== 'object') return;
    for (const locale of ['fr', 'en']) {
      const entries = collection[locale];
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
      for (const [key, value] of Object.entries(entries)) {
        if (typeof value === 'string') dictionaries[locale][key] = value;
      }
    }
  }
  function dataLabel(value, category) {
    const text = String(value == null ? '' : value);
    return language === 'fr' && labels[category] && own(labels[category], text) ? labels[category][text] : text;
  }
  function options(values, category) {
    return (Array.isArray(values) ? values : []).map(value => {
      const option = value !== null && typeof value === 'object' ? { ...value } : { value, label: value };
      // Explicitly requested enum/UI options only. Never apply this to user names.
      option.label = category ? dataLabel(option.label, category) : t(String(option.label));
      return option;
    });
  }
  function description(item, type) {
    const original = typeof item?.description === 'string' ? item.description : '';
    if (language !== 'fr' || !item || (type !== 'style' && type !== 'preset')) return original;
    const factory = (type === 'style' ? A.STYLES : A.PRESETS)?.find(entry => entry.id === item.id);
    // Protect imported/saved descriptions, including a snapshot reusing a factory ID.
    if (!factory || factory.description !== original || item.state) return original;
    if (type === 'style') return styleDescriptions[factory.id] || original;
    if (factory.id === 'init') return 'Un point de départ simple avec les six musiciens et une progression de quatre mesures modifiable.';
    if (factory.id === 'first-session') return 'Un arrangement de groupe précis. Une session C–Am–F–G immédiate : caisse claire nette, basse ronde et claviers imbriqués.';
    const translated = styleDescriptions[factory.styleId];
    return translated ? translated + ' Une session d’ensemble reproductible de ' + factory.chords.length + ' mesures.' : original;
  }
  const diagnosticTemplates = [
    [/^Unable to restore the native session: (.+)$/s, 'Unable to restore the native session: {error}', 'error'],
    [/^Chord not recognised: (.+)$/s, 'Chord not recognised: {chord}', 'chord'],
    [/^Invalid bar (\d+)\.$/, 'Invalid bar {bar}.', 'bar'],
    [/^Unknown parameter: ([A-Za-z0-9.]+)$/, 'Unknown parameter: {path}', 'path'],
    [/^Invalid musician: (drums|bass|piano|guitar|organ|lead)$/, 'Invalid musician: {musician}', 'musician'],
    [/^The session is missing musician (drums|bass|piano|guitar|organ|lead)\.$/, 'The session is missing musician {musician}.', 'musician']
  ];
  function message(value) {
    const text = typeof value === 'string' ? value : String(value ?? '');
    if (own(dictionaries.en, text)) return t(text);
    const layout = /^MIDI input: (yes|no); main output: (\d+); total output: (\d+)$/.exec(text);
    if (layout) return t('MIDI input: {midi}; main output: {main}; total output: {total}', {
      midi: t(layout[1]), main: layout[2], total: layout[3]
    });
    for (const [pattern, key, param] of diagnosticTemplates) {
      const match = pattern.exec(text);
      if (match) return t(key, { [param]: param === 'error' ? message(match[1]) : match[1] });
    }
    return text;
  }

  A.t = t;
  A.message = message;
  A.i18n = { getLanguage: () => language, setLanguage, register, dataLabel, options, description,
    has: (key, locale = language) => !!dictionaries[locale] && own(dictionaries[locale], key),
    subscribe(listener) { if (typeof listener !== 'function') return () => {}; listeners.add(listener); return () => listeners.delete(listener); },
    storageKey: STORAGE_KEY };
  updateDocument();
  if (typeof global.addEventListener === 'function') global.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY && (event.newValue === 'fr' || event.newValue === 'en')) setLanguage(event.newValue, { persist: false });
  });
})(globalThis);
