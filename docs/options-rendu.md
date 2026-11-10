# Options de rendu pour Zbuild

État du document : **10 novembre 2026**. Exploration pour le MVP ; aucune migration ni dépense décidée. Les priorités et efforts ci-dessous sont notre appréciation pour ce projet, pas des résultats de benchmark.

## Besoin et point de départ

L’objectif est de raccourcir les itérations sur des espaces haut de gamme : changer un matériau, une couleur ou un meuble, conserver une perspective stable, puis produire un visuel présentable. L’architecte doit pouvoir travailler sans maîtriser un logiciel 3D complet. La géométrie, les dimensions et les choix du projet doivent rester éditables ; un fonctionnement local est prioritaire.

**Déjà présent dans Zbuild :** plan 2D, murs et ouvertures en 3D, vue Three.js / WebGL, ombres, mobilier GLB texturé ABO, sélection, déplacement, rotation et export PNG. Un aperçu expérimental 67.js permet aussi de comparer le rendu de la scène. Le résultat actuel est une maquette de travail. Il n’y a encore ni éclairage global calculé, ni path tracing, ni export Blender, ni génération IA.

**Proposition de départ :** conserver Three.js pour dessiner et naviguer ; améliorer son éclairage ; essayer un mode de rendu progressif dans le navigateur ; préparer ensuite une passerelle locale vers Blender/Cycles pour les images finales. Ajouter les retouches IA après stabilisation des caméras et de la géométrie.

## Les familles à distinguer

| Famille                           | Produit obtenu                                                                               | Usage dans Zbuild                             |
| --------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Rasterisation temps réel          | Vue immédiatement manipulable ; éclairage en partie approximé                                | Dessin, placement, matériaux, navigation      |
| Ray tracing / path tracing        | Reflets, rebonds de lumière et transparences calculés ; image parfois progressive et bruitée | Présentation et image finale                  |
| Éclairage précalculé, ou « bake » | Lumière enregistrée dans des textures ou des sondes                                          | Visite fluide d’un espace déjà stabilisé      |
| Rendu stylisé / sketch            | Traits, aplats, contours et volumes lisibles                                                 | Esquisse et validation des intentions         |
| Retouche générative               | Nouvelle image guidée par un rendu, un masque ou une consigne                                | Variantes d’ambiance et corrections ciblées   |
| Reconstruction / radiance fields  | Représentation d’un espace photographié permettant de nouveaux points de vue                 | Référence d’existant, visite et relevé visuel |

Ces familles peuvent se compléter. **WebGPU est une API graphique et de calcul : son adoption seule ne transforme pas une maquette en rendu photoréaliste.** Three.js propose un moteur WebGPU avec repli WebGL 2 ; un algorithme d’éclairage reste à choisir. [Documentation Three.js](https://threejs.org/manual/pages/webgpurenderer)

## 1. Rendre directement dans le navigateur

« Local » signifie ici que le calcul et les données de scène peuvent rester sur le poste, après mise à disposition des fichiers nécessaires.

| Solution                             | Apport                                                              | Intégration / limites pour nous                                                                                                                                                                                                                                                            | Priorité proposée                   |
| ------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| **Three.js / WebGLRenderer**         | Vue PBR interactive, ombres et post-traitement                      | Déjà utilisé. Améliorer matériaux, lumière, exposition et performances avant de changer de moteur. [Documentation](https://threejs.org/docs/pages/WebGLRenderer)                                                                                                                           | **Immédiate**                       |
| **Three.js / WebGPURenderer + TSL**  | Moteur moderne, matériaux nodaux, accès au calcul GPU               | Tester la migration des effets, du chargement de textures et des exports ; le repli WebGL ne rend pas tout calcul WebGPU portable. [Guide](https://threejs.org/manual/pages/webgpurenderer)                                                                                                | Prototype ciblé                     |
| **three-gpu-pathtracer**             | Path tracing progressif pour Three.js                               | Candidat à un bouton « Rendu ». Requiert un essai avec notre version de Three, les matériaux ABO et les modifications de scène ; ne pas supposer des performances interactives dans un intérieur. [Projet et exemples](https://github.com/gkjohnson/three-gpu-pathtracer)                  | **Premier essai photoréaliste web** |
| **Path tracer WebGPU sur mesure**    | Contrôle sur le moteur et possibilités de différenciation technique | Il faut développer et maintenir accélération spatiale, intégrateurs, accumulation et débruitage. WebGPU fournit les moyens de calcul, pas ce moteur complet. [Spécification](https://www.w3.org/TR/webgpu/)                                                                                | R&D après preuve du besoin          |
| **Babylon.js**                       | Autre moteur web complet, avec prise en charge WebGPU               | Alternative crédible, mais migration des scènes et interactions à justifier par un avantage mesuré. [Documentation WebGPU](https://doc.babylonjs.com/setup/support/webGPU)                                                                                                                 | Veille / comparaison                |
| **PlayCanvas**                       | Moteur web avec outils de rendu et écosystème d’édition             | Comparer un cas précis ; distinguer moteur intégré, éditeur et services hébergés. [Documentation graphique](https://developer.playcanvas.com/user-manual/graphics/)                                                                                                                        | Veille / comparaison                |
| **Lightmaps et sondes précalculées** | Éclairage riche affiché rapidement dans Three.js                    | Préparer les UV et le calcul externe. Déplacer une cloison ou changer fortement un matériau peut imposer de recalculer. [Lightmaps Blender](https://docs.blender.org/manual/en/latest/render/cycles/baking.html), [matériau Three.js](https://threejs.org/docs/pages/MeshStandardMaterial) | Après stabilisation d’une variante  |

### 67.js : candidat ajouté et aperçu intégré

[67.js](https://github.com/codepawl/67.js) est un moteur WebGL2 indépendant de Three.js, sous [licence MIT](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/LICENSE). La version npm **0.18.0** est fixée dans Zbuild ; les sources consultées correspondent à la révision `140fcda38139278d945a1e140b5f04e2fa250275`.

| Brique                                            | Intérêt pour nous                                         | État dans Zbuild                                                        |
| ------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| Renderer67 : PBR, ombres, budget mémoire          | Comparer un autre rendu sur notre géométrie réelle        | **Aperçu intégré**, chargé au clic sur « Aperçu 67.js »                 |
| Import glTF, Meshopt et KTX2 avec décodeur fourni | Réutiliser les objets ABO, leurs textures et leur échelle | Intégré avec les fichiers et le cache existants                         |
| Path tracer CPU/GPU et module progressif          | Candidat supplémentaire pour une image finale web         | Disponible en modules dans le paquet ; **pas activé dans notre aperçu** |
| Lumière d’environnement HDRI, précalcul et traits | Pistes pour le rendu intérieur et le sketch               | À comparer sur le pilote                                                |
| Scènes décrites en données et serveur MCP         | Pilotage de scènes par un agent                           | Non connecté dans Zbuild ; sujet distinct du rendu visuel               |

Sources : [contrat du renderer](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/docs/learn/renderer-reference.md), [import glTF](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/docs/gltf.md), [modules publiés](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/package.json), [traceur progressif](https://github.com/codepawl/67.js/blob/140fcda38139278d945a1e140b5f04e2fa250275/src/path-tracer-progressive.js).

L’aperçu est un instantané de la scène à son ouverture : murs avec leurs vraies ouvertures, mobilier, hauteur de coupe et cadrage. On peut tourner autour de la maquette, zoomer, comparer deux éclairages et exporter un PNG attribué. Il ne modifie pas le projet. Son module est chargé à la demande ; l’édition et sa vue habituelle restent en Three.js. L’éclairage propre à l’aperçu en fait une comparaison qualitative, pas un benchmark à conditions identiques.

**Points de vigilance issus du contrat d’import :** l’API n’est pas compatible directement avec Three.js ; une passerelle est donc nécessaire. Les textures GPU compressées ne sont pas lisibles par le path tracer 67.js : prévoir un décodage RGBA8 pour cet essai, avec une mémoire supérieure. Le renderer raster décrit encore la transmission glTF comme un paramètre importé sans rendu de transmission ; le verre architectural demande une validation dédiée. Les avertissements d’import sont consultables dans l’aperçu.

**Décision proposée :** comparer cet aperçu avec la vue Three.js, puis tester séparément le module progressif sur une petite pièce. Ne pas généraliser les performances ou promettre une équivalence Cycles avant ce test.

### Ce qui améliorerait déjà la vue actuelle

- Une lumière d’environnement HDRI, une exposition cohérente et des ombres de contact adaptées à l’échelle du projet.
- Des matériaux avec textures de couleur, rugosité, normales et métal correctement interprétées ; une échelle de texture stable entre les variantes.
- Des caméras enregistrées, dont une perspective intérieure ; la vue axonométrique actuelle ne couvre pas les besoins de visuels commerciaux.
- Des budgets de géométrie et de textures, le partage des ressources et une qualité d’affichage ajustable.
- Un mode « esquisse » et un mode « matière » séparés du futur calcul d’une image finale.

Ces éléments constituent des travaux proposés. Changer de moteur ne corrige pas à lui seul un mauvais éclairage, des UV incorrects ou une géométrie de mur qui se chevauche.

## 2. Moteurs locaux pour les images finales

Ces moteurs tournent dans une application native ou un processus séparé. Pour les utiliser depuis Zbuild, il faut un export et/ou un compagnon local qui reçoit une scène, lance un calcul et renvoie l’image. Un navigateur ordinaire ne lance pas directement Blender sur le poste.

| Solution                         | Atout principal                                                    | Contraintes et rôle possible                                                                                                                                                                                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Blender / Cycles**             | Moteur de production avec calcul CPU et GPU, dont Metal sur Apple  | Notre premier candidat local : automatisation Python et rendu en ligne de commande. Export des caméras, lumières et matériaux à fiabiliser. [Cycles](https://www.blender.org/features/rendering/), [ligne de commande](https://docs.blender.org/manual/en/latest/advanced/command_line/render.html)                    |
| **Blender / EEVEE**              | Rendu rapide dans le même écosystème Blender                       | Utile pour prévisualisations et animations ; il faut tester ses approximations sur les intérieurs, le verre et les reflets. [Introduction](https://docs.blender.org/manual/en/latest/render/eevee/introduction.html)                                                                                                   |
| **Chaos V-Ray**                  | Écosystème de rendu architectural et nombreux logiciels hôtes      | Intéressant si le client possède déjà ses scènes et matériaux V-Ray. Choisir précisément hôte, moteur CPU/GPU et licence d’intégration. V-Ray 7 apporte Metal RT sur macOS. [Produit](https://www.chaos.com/vray), [Mac / GPU](https://support.chaos.com/hc/en-us/articles/4412218197265-Can-I-use-V-Ray-GPU-on-macOS) |
| **Chaos Corona**                 | Workflow apprécié pour la visualisation architecturale             | Rendu principalement CPU ; plugins commerciaux pour 3ds Max et Cinema 4D. À considérer comme connexion à un workflow existant. [Exigences officielles](https://support.chaos.com/hc/en-us/articles/4665349542417-What-are-the-system-requirements-of-Corona)                                                           |
| **FStormRender**                 | Moteur GPU évoqué par Joe pour ses rendus                          | Dépendance à 3ds Max et NVIDIA : pas un moteur directement embarquable dans notre navigateur ou notre poste Mac. À évaluer sur une machine compatible si le pilote le justifie. [Produit](https://fstormrender.com/), [matériel](https://fstormrender.com/manual/hardware-requirements/)                               |
| **Autodesk Arnold**              | Moteur de production CPU/GPU et intégration dans les logiciels 3D  | Utile si le client travaille déjà avec Maya ou un autre hôte compatible ; le rendu GPU impose NVIDIA. [Exigences](https://help.autodesk.com/cloudhelp/ENU/AR-Core/files/arnold_user_guide_ac_system_requirements_html.html)                                                                                            |
| **Maxon Redshift**               | Rendu GPU de production ; prise en charge Apple Silicon            | Candidat si l’écosystème Cinema 4D est déjà présent ; vérifier les combinaisons exactes hôte / OS / GPU. [Produit](https://www.maxon.net/en/redshift), [compatibilité](https://www.maxon.net/en/requirements/redshift-requirements)                                                                                    |
| **OTOY OctaneRender / Octane X** | Rendu GPU ; déclinaison Metal pour Mac                             | Comparer les éditions et plugins sur le matériel réel. Un moteur natif supplémentaire implique une conversion de matériaux et une licence adaptée. [Offre et exigences](https://www.otoy.com/render/octane-render/demo/)                                                                                               |
| **LuxCoreRender**                | Autre moteur physique open source                                  | Candidat technique pour un service de rendu spécialisé ; intégration et compatibilité des scènes à valider. [Projet](https://luxcorerender.org/)                                                                                                                                                                       |
| **Mitsuba 3**                    | Rendu orienté recherche, notamment rendu inverse et différentiable | Pertinent pour une future recherche sur l’estimation de matériaux ou d’éclairage ; effort important pour un outil d’architecte. [Projet EPFL](https://www.mitsuba-renderer.org/)                                                                                                                                       |

**Choix proposé : Blender/Cycles d’abord.** Il correspond au workflow déjà décrit pendant la réunion et permet une chaîne pilotable par code. Les autres moteurs deviennent prioritaires si un client apporte un corpus de scènes, des licences et un workflow qui leur sont liés. Une licence utilisateur ne suffit pas à conclure qu’un moteur peut être redistribué ou proposé comme service : vérifier ce point au moment de choisir l’intégration commerciale.

## 3. Applications de visualisation et moteurs temps réel natifs

| Solution                        | Usage                                                    | Ce que cela implique pour Zbuild                                                                                                                                                                                                                                        |
| ------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Unreal Engine / Lumen**       | Éclairage global dynamique et visite interactive         | Puissant pour des scènes immersives ; pipeline de contenu, application native et synchronisation à construire. [Lumen](https://dev.epicgames.com/documentation/en-us/unreal-engine/lumen-global-illumination-and-reflections-in-unreal-engine)                          |
| **Unreal Engine / Path Tracer** | Images finales dans le même environnement Unreal         | À comparer à Cycles si l’on retient déjà Unreal pour la visite ; vérifier les plateformes et fonctionnalités supportées. [Documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/path-tracer-in-unreal-engine)                                      |
| **Twinmotion**                  | Présentations architecturales et mise en scène rapide    | Bonne référence de workflow ou sortie vers un outil métier. Son path tracer n’est pas pris en charge sur macOS dans la documentation consultée. [Compatibilité](https://dev.epicgames.com/documentation/twinmotion/hardware-and-software-specifications-for-twinmotion) |
| **Enscape**                     | Visualisation immédiate depuis un logiciel de conception | Intérêt pour des architectes déjà équipés de son logiciel hôte ; ce n’est pas une simple bibliothèque JavaScript. [Comparaison officielle](https://support.chaos.com/hc/en-us/articles/12796428292753-Enscape-V-Ray-or-Vantage)                                         |
| **Chaos Vantage**               | Exploration de scènes V-Ray par ray tracing              | À considérer pour un pipeline V-Ray existant ; l’entrée attendue et les fonctions disponibles doivent guider l’export. [Produit](https://support.chaos.com/hc/en-us/articles/4403291085969-What-is-Chaos-Vantage)                                                       |
| **D5 Render**                   | Application de visualisation architecturale sur GPU      | Candidat pour un workflow externe sur Windows et matériel compatible ; pas une dépendance native du navigateur. [Exigences](https://www.d5render.com/specs)                                                                                                             |
| **Lumion**                      | Présentation architecturale et environnements détaillés  | Application externe ; la version Lumion 2026 documentée nécessite Windows. [Exigences](https://lumion.com/product/system-requirements)                                                                                                                                  |

Pour un MVP léger et local, ces outils constituent surtout des destinations d’export, des références de qualité ou des voies alternatives. Remplacer tout l’éditeur Three.js par l’un d’eux serait un changement de produit à chiffrer séparément.

## 4. Calcul distant et rendu dans le cloud

Le cloud est un **lieu d’exécution**, pas un moteur de rendu supplémentaire. Il peut héberger Cycles, un moteur commercial autorisé, une application interactive ou une chaîne IA.

| Option                                        | Apport                                                                       | Contraintes                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Worker Blender sur un serveur de l’agence** | Calcul partagé tout en gardant les données dans l’infrastructure de l’agence | Installation, file de jobs, suivi, versions et maintenance. Le navigateur envoie la scène à ce serveur.                                                                                                                                                                                                       |
| **Worker Blender sur une machine GPU louée**  | Capacité ponctuelle pour calculs lourds                                      | Transfert hors du poste, coût de machine et de stockage, fermeture des instances inutilisées. Même pipeline Blender que pour le calcul local.                                                                                                                                                                 |
| **Ferme gérée, par exemple Chaos Cloud**      | Service prêt à l’emploi pour les moteurs et formats pris en charge           | Vérifier moteur, plugins, coût d’un projet témoin, rétention et accès aux fichiers. [Chaos Cloud](https://www.chaos.com/cloud)                                                                                                                                                                                |
| **Unreal Pixel Streaming**                    | Interaction dans le navigateur avec une application Unreal distante          | Le navigateur reçoit une vidéo interactive ; le rendu est effectué sur une machine native. Latence, bande passante et capacité par session à mesurer. Peut aussi tourner sur un PC de l’agence. [Documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/pixel-streaming-in-unreal-engine) |
| **API d’image / de rendu gérée**              | Intégration rapide d’un service spécialisé                                   | Qualité, prix, droits d’utilisation, politique de données et disponibilité propres au fournisseur ; ne pas dépendre d’un seul service dans le modèle de projet.                                                                                                                                               |

Pour notre contexte, un calcul distant serait une option explicite. La vue et les modifications du projet doivent continuer à fonctionner localement. « Hébergé dans le cloud » et « confidentiel pour l’agence » ne sont pas équivalents ; le choix dépend du déploiement et du contrat du pilote.

## 5. IA, illustration et reconstruction

| Option                                                          | Ce qu’elle permet                                                 | Limite à intégrer au produit                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ComfyUI local + modèles d’image**                             | Image-to-image, retouche masquée et workflows réutilisables       | Installation et mémoire nécessaires ; sélectionner les modèles selon le matériel et leurs licences. Le local suppose aussi de choisir des nœuds qui exécutent les traitements localement. [Inpainting](https://docs.comfy.org/tutorials/basic/inpaint)                                                        |
| **ControlNet : profondeur, contours, normales selon le modèle** | Guider une génération avec des informations issues de notre scène | Les conditions améliorent le contrôle mais ne garantissent pas une correspondance géométrique exacte ; tester chaque couple modèle / condition. [Documentation](https://docs.comfy.org/tutorials/controlnet/controlnet)                                                                                       |
| **API de retouche d’image**                                     | Variantes et corrections sans installer un modèle sur le poste    | Image envoyée à un service tiers ; coût par traitement, contraintes de données et résultats variables. Fournisseur à choisir seulement après comparaison sur le pilote.                                                                                                                                       |
| **Chaos AI Enhancer**                                           | Amélioration d’images dans l’écosystème Chaos                     | Traitement via Chaos Cloud ; intéressant si cet écosystème est retenu. Ne résout pas la modélisation paramétrique. [Présentation officielle](https://blog.chaos.com/introducing-chaos-ai-enhancer)                                                                                                            |
| **Contours / toon dans Three.js**                               | Esquisses rapides à partir de la scène existante                  | Style à construire ; conserver les traits utiles aux architectes plutôt que toutes les arêtes des triangles. [MeshToonMaterial](https://threejs.org/docs/pages/MeshToonMaterial)                                                                                                                              |
| **Blender Freestyle / Line Art**                                | Dessin de contours et illustration depuis la 3D                   | Sortie plus stylisée ; pipeline externe et règles de traits à préparer. [Freestyle](https://docs.blender.org/manual/en/latest/render/freestyle/introduction.html), [Line Art](https://docs.blender.org/manual/en/latest/grease_pencil/modifiers/generate/line_art.html)                                       |
| **3D Gaussian Splatting**                                       | Navigation photoréaliste autour d’un espace capturé               | Excellent candidat pour montrer l’existant. Une capture classique ne fournit pas directement des murs cotés, des matériaux indépendants et des objets paramétriques modifiables ; prévoir une scène hybride si nécessaire. [Publication originale](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/) |
| **NeRF et autres radiance fields**                              | Synthèse de nouveaux points de vue depuis des observations        | Même distinction entre reconstruction visuelle et modèle de conception éditable ; entraînement, capture et navigation à évaluer séparément. [Publication NeRF](https://www.matthewtancik.com/nerf)                                                                                                            |

Pour un changement précis de canapé, de cloison ou de matériau, modifier la **scène 3D de référence** puis recalculer l’image. Une variante IA doit rester identifiée comme une image dérivée, avec sa caméra, son masque et sa version source ; elle ne remplace pas automatiquement le plan ou la nomenclature du mobilier.

## 6. Compatibilité avec les objets ABO

Le catalogue [CodePawl / ABO GLB](https://huggingface.co/datasets/codepawl/abo-glb) fournit plusieurs versions des mêmes objets. Zbuild utilise les modèles **LOD1**, des textures **KTX2** et la compression **Meshopt** pour limiter les transferts et la mémoire. Les dimensions sont en mètres ; le chargement translate les objets pour les centrer et les poser au sol.

| Destination                    | Traitement à prévoir                                                                                                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vue Three.js actuelle          | Chargement et décodage déjà intégrés, textures conservées, ressources partagées entre les instances.                                                                                                |
| Path tracer dans le navigateur | Tester les matériaux et textures après décodage, les lumières, les transparences et la mémoire ; le succès du chargement GLB ne prouve pas la compatibilité du moteur de rendu.                     |
| Blender ou autre moteur natif  | Vérifier les extensions glTF acceptées. Prévoir un GLB décompressé et des textures adaptées à l’importeur, ou une conversion directe ; ne pas supposer que le fichier LOD1 est importable tel quel. |
| Image finale rapprochée        | Comparer LOD1 à une version plus détaillée avant de promettre la fidélité des formes et textures ; le téléchargement et la mémoire seront plus élevés.                                              |
| Retouche IA                    | Exporter image, masque d’objet et éventuellement profondeur / normales ; conserver la référence du produit dans la scène.                                                                           |

La licence du mobilier est distincte de celle du moteur. Conserver les crédits Amazon.com / ABO, CodePawl et CC BY 4.0 dans la chaîne d’export. Voir [l’attribution du projet](../public/abo/ATTRIBUTION.md).

## 7. Architecture proposée pour garder les choix ouverts

```text
Projet éditable : murs, ouvertures, objets, matériaux, lumières, caméras
  ├── Vue interactive Three.js
  ├── Rendu progressif navigateur — à prototyper
  └── Export de scène + manifeste
        ├── Compagnon local Blender / Cycles
        ├── Worker de l’agence ou cloud, sur choix explicite
        └── Images et passes → retouche IA optionnelle
```

Le manifeste doit identifier les objets et versions, leurs transformations en mètres, les matériaux, les lumières, la caméra et les paramètres de sortie. Une modification crée une nouvelle version du rendu ; elle doit pouvoir être annulée dans le projet.

Points à tester aux frontières : orientation des axes, champ de vision et cadrage, unités, couleurs et exposition, UV, matériaux transparents, fidélité des objets, attribution et disponibilité locale des fichiers. glTF facilite le transport d’une scène mais ne garantit pas un rendu identique entre moteurs.

Un serveur local ne sera pas seulement un bouton « lancer Blender » : il devra gérer les tâches, leur progression, l’annulation et la récupération des résultats. Il restera limité aux opérations et fichiers nécessaires au projet.

## 8. Ordre d’expérimentation proposé

| Étape                                                   | Résultat concret attendu                                             | Condition pour poursuivre                                                   |
| ------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **1. Améliorer Three.js**                               | Un intérieur pilote avec éclairage, matériaux et caméra présentables | Navigation et changements de mobilier restent fluides sur les postes cibles |
| **2. Essayer le path tracing web**                      | Même scène et même caméra en rendu progressif                        | Qualité, convergence et mémoire acceptables sans bloquer l’édition          |
| **3. Prouver l’export Cycles local**                    | Une image reproductible lancée depuis un export de Zbuild            | Dimensions, cadrage, mobilier et matériaux correctement transférés          |
| **4. Tester une retouche IA masquée**                   | Une variante liée à la version exacte de la scène                    | La zone demandée change sans altérer les éléments à préserver               |
| **5. Ajouter les intégrations demandées par le pilote** | Moteur commercial ou exécution distante, si nécessaire               | Budget, besoin réel et conditions d’intégration confirmés                   |

### Mesures à collecter sur une scène commune

- Même géométrie, mêmes objets et matériaux, même caméra, même résolution ; documenter les différences d’éclairage qui ne peuvent pas être reproduites exactement.
- Temps d’ouverture, première image exploitable, temps d’image finale, fréquence d’affichage pendant les déplacements et délai d’une modification de matériau.
- Mémoire et taille des fichiers, stabilité après une série d’itérations, résultat en l’absence de réseau après préparation locale.
- Qualité jugée sur les ombres, le bois, les tissus, le verre, les miroirs, les métaux et les fenêtres ; cohérence entre variantes.
- Coût mesuré par image ou session pour les options distantes, avec le détail du poste local et du GPU utilisés.

Le poste de développement est un Mac ; la configuration exacte des machines des architectes reste à relever. Il faut donc mesurer sur ces postes avant d’annoncer des temps de rendu ou de choisir un moteur imposant Windows/NVIDIA. Les modes GPU de V-Ray, Redshift et Octane sur Mac existent, avec des exigences propres à leurs éditions ; FStorm reste lié à son environnement 3ds Max/NVIDIA, et le path tracer Twinmotion est une restriction distincte.

## 9. Questions à trancher avec le pilote

1. Priorité : image fixe finale, variantes rapides pendant une réunion, ou navigation immersive ?
2. Quel niveau de fidélité faut-il garantir pour les références exactes de mobilier et de matériaux ?
3. Quels logiciels, formats, scènes et licences l’agence possède-t-elle déjà ?
4. Quel matériel est disponible et quelle installation locale est acceptable ?
5. Le client autorise-t-il des traitements distants, et pour quelles données ?
6. Quel budget et quelles scènes servent de référence pour accepter la qualité ?

**RunChat**, mentionné en réunion, sert ici de référence de workflow et d’interface ; **MCP** ou un agent pilotant Blender concerne l’orchestration. Ni l’un ni l’autre ne remplace le choix du moteur. Les sujets Zama/FHE et paiement restent indépendants de cette sélection technique.
