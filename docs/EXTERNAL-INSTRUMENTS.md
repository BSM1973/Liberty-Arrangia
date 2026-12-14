# ARRANGIA 0.4.0 — instruments externes

## Charger son instrument depuis une tranche

1. Ouvrir ARRANGIA natif dans le DAW ou comme application autonome.
2. Cliquer sur **Plugin…** dans la tranche du musicien à remplacer.
3. Cliquer sur **Scan installed**, ou sur **Browse…** pour ajouter un VST3
   installé dans un autre dossier. Sur Mac, les Audio Units sont également
   disponibles. L’analyse se lance uniquement à la demande.
4. Rechercher un nom ou un fabricant, sélectionner l’instrument, puis cliquer
   sur **Load instrument**. Le nom et le statut proviennent du moteur natif.
5. Cliquer sur **Open editor** pour choisir un son et régler le plugin.

Un instrument est indépendant dans chacune des six tranches. Charger le même
plugin dans deux tranches crée deux instances avec leurs propres réglages.
Les instruments externes ne sont ni téléchargés ni fournis avec ARRANGIA.

## Routage et jeu musical

ARRANGIA envoie à l’instrument les notes de son musicien : accords, motif,
registre, transposition, tessiture, vélocité et paramètres MIDI applicables.
Chaque instance reçoit ces notes sur **son canal 1** ; elle ne partage pas un
port MIDI avec les cinq autres. Le clavier entrant pilote le musicien sélectionné.
Sustain, modulation, pitch bend et pression sont transmis au plugin sélectionné.
Le transport, le tempo et la position suivent le DAW ; l’application autonome
fournit son propre transport.

| Choix de sortie | Audio local | MIDI vers le DAW |
|---|---|---|
| Local instrument | Synthèse interne ou plugin chargé | Non, sauf option globale d’envoi |
| MIDI to DAW | Silencieux, plugin conservé en mémoire | Oui |
| Local + MIDI to DAW | Synthèse interne ou plugin chargé | Oui |

Le canal **DAW MIDI channel** s’applique uniquement à la sortie vers le DAW.
Le fader, la balance stéréo, les départs de réverbération/délai, mute/solo et
le master traitent le son du plugin. Les réglages de timbre et d’enveloppe du
synthétiseur interne sont désactivés lorsqu’un plugin le remplace : utiliser
les commandes de l’éditeur du plugin pour modifier son son.

Les latences déclarées par les instruments sont compensées entre les tranches,
jusqu’à 65 536 échantillons, et la latence globale est annoncée au DAW.
La sortie MIDI vers le DAW conserve le placement des notes du séquenceur.

## Bypass, remplacement et plugin absent

**Bypass plug-in** rend le plugin local silencieux et conserve ses réglages.
Il ne fait pas réapparaître le synthétiseur interne et ne coupe pas la sortie
MIDI indépendante vers le DAW. **Use internal instrument** retire le plugin
et réactive explicitement la synthèse de cette tranche.

En cas d’erreur de chargement ou de plugin absent à la réouverture d’un projet,
le nom et l’erreur restent visibles. ARRANGIA ne remplace pas automatiquement
ce son par un instrument différent. Réinstaller le plugin attendu ou sélectionner
volontairement un autre instrument permet de reprendre la partie.

## Sauvegarde

Le projet du DAW conserve la description du plugin et son état natif, y compris
le son et les réglages exposés par le plugin. Les banques et les échantillons
externes restent gérés par l’instrument et doivent être disponibles sur le poste.

Les snapshots **Save/Save as…** de l’interface et l’export JSON stockent
l’arrangement musical ; ils ne transportent pas les états binaires des plugins.
Ils ne remplacent donc pas l’enregistrement du projet dans le DAW.
Dans l’application autonome, le menu natif **Options → Save current state…**
enregistre l’état complet, avec les instruments et leurs réglages. Utiliser
**Options → Load a saved state…** pour le rouvrir ; les plugins et leurs banques
doivent rester installés. Ces commandes sont distinctes des snapshots musicaux
Save/Save as… affichés dans l’interface ARRANGIA.

Chaque état de plugin est limité à 32 Mio. Si une capture d’état échoue ou dépasse
cette limite, ARRANGIA signale le problème et conserve son dernier état complet
disponible, au lieu de produire volontairement une sauvegarde partielle.

## Compatibilité et portée des contrôles

- VST3 natifs sur Windows x64 et Mac ; Audio Units classiques (AUv2) sur Mac.
  Les extensions AUv3 ne font pas partie du scan de cette version.
- Plugin et processus ARRANGIA doivent partager une architecture compatible.
  Un processus Apple Silicon ne peut pas charger directement un VST3 Intel seul.
- Le rack accueille les instruments avec entrée MIDI et sortie audio mono ou
  stéréo. Les sorties auxiliaires ne sont pas exposées comme bus distincts dans
  ARRANGIA ; chaque musicien retourne une paire stéréo au mixeur.
- L’instrument tiers doit être installé et activé selon son propre système.
- Les plugins exécutent leur code dans le processus audio. ARRANGIA n’ajoute
  pas de sandbox de processus garantissant l’isolation d’un plugin qui plante.
- L’interface HTML autonome peut montrer les commandes, mais indique que
  l’hébergement natif est indisponible et ne simule aucun chargement réussi.

Les tests comprennent un instrument fixture chargé comme véritable VST3, les
échanges MIDI/audio, l’état, le remplacement et le mixage. La fenêtre native
WKWebView/WebView2 vérifie aussi la réponse du moteur et le choix d’instrument.
Le test navigateur du dialogue utilise un backend explicitement simulé et
complète ces contrôles ; il ne constitue pas un test de plugin commercial.
La qualification d’un produit tiers particulier demande son installation et
un essai avec ce produit.
