# FUMBBL Replay

Application mobile (PWA installable sur Android, ou APK via Capacitor) pour regarder les matchs
[FUMBBL](https://fumbbl.com) :

- **Replays** : n'importe quel match terminé, par numéro de replay ou lien FUMBBL.
- **Ligues** : les matchs en cours sont classés par ligue (groupe FUMBBL) ou par division ; les ligues suivies
  (★, par défaut WC27 Training) apparaissent en premier. La page d'une ligue montre ses matchs en cours et ses
  derniers matchs joués (avec téléchargement).
- **Coachs** : recherche d'un coach → ses derniers matchs du plus récent au plus ancien (bilan V/N/D,
  « Voir plus » pour remonter), téléchargement d'un replay ou des 5/10/20/50 derniers d'un coup.
- **Hors connexion** : « ⬇ Télécharger » enregistre le replay (≈ 200 Ko compressé) et les images des
  joueurs sur l'appareil. La Bibliothèque se lit sans réseau ; import/export de fichiers `.json.gz`.
- **Direct** : les matchs en cours (`/api/match/current`), suivis en temps réel en mode spectateur
  (compte FUMBBL requis). Pas de retour en arrière : on regarde l'action en cours. Chat des spectateurs
  (lecture et écriture ; les messages ne sont vus que par les spectateurs, pas par les joueurs). Appui long
  sur le compteur 👁 au-dessus du chat : liste des joueurs et spectateurs connectés.
- Visionneuse : terrain avec les sprites FUMBBL (vertical en portrait), lecture/pause, vitesse ×0,25 à ×8,
  action par action, saut par tour, journal des actions en français (dés, blocages, blessures…),
  bancs (onglet annoté « réserves-sortis » par équipe, icônes groupées par état avec les lettres de compétences ;
  au clic / appui long : fiche avec comment / quand / par qui le joueur est sorti et ses jets de blessure). Sur le terrain : dés de blocage,
  jets de d6, résultats d'armure/blessure, étiquette BLITZ / FOUL sur le joueur qui déclare l'action
  (retirée si l'action est annulée), viseur sur la cible du blitz, joueurs à terre barrés / sonnés en croix, lettres des compétences
  gagnées (B, D, G, T, M, W, F, bt, ss, sb, dp) et point jaune pour les autres. Sur téléphone : terrain pleine largeur,
  actions et chat côte à côte (dernières lignes, défilement).

## Démarrer

```bash
npm install
npm run dev        # http://localhost:5173 (aussi accessible depuis le téléphone sur le réseau local)
npm test           # rejoue un vrai match et vérifie l'état final
npm run build      # PWA dans dist/
npm run serve      # sert dist/ + relais WebSocket sur http://localhost:8080
```

## Comment ça marche

Basé sur le code de [christerk/ffb](https://github.com/christerk/ffb) (client/serveur Java de FUMBBL) :

| Besoin | Source |
|---|---|
| Listes de matchs, coachs, équipes | API REST publique `https://fumbbl.com/api/...` (CORS ouvert) |
| Ligue d'une équipe, nom et équipes d'un groupe | `GET /api/team/get/{id}` (`league`), `/api/group/get/{id}`, `/api/group/teams/{id}` |
| Derniers matchs d'une ligue | liste globale `GET /api/match/list/{idMatch}` (250 par page) filtrée sur les équipes du groupe |
| Derniers matchs d'un coach | `GET /api/match/list/{coach}[/{idDuDernierMatch}]` (250 par page) |
| Replay d'un match terminé | `GET /api/replay/get/{replayId}/gz` : état final + journal des commandes |
| Replay d'un match en cours / repli | WebSocket FFB `ws://fumbbl.com:22223/command`, commande `clientReplay` |
| Direct temps réel | même WebSocket, `clientPasswordChallenge` puis `clientJoin` en mode `spectator` |

Les messages WebSocket sont du JSON compressé LZString (UTF‑16) ; le serveur répond en trames binaires.
Comme `ClientReplayer` du client Java, la visionneuse reconstruit l'état initial à partir des équipes,
puis applique les `modelChange` de chaque `serverModelSync` (`src/ffb/model.ts`). Des instantanés tous les
100 coups permettent de naviguer instantanément. Le test `tests/model.test.ts` vérifie qu'en rejouant les
3 495 commandes d'un vrai match on retombe exactement sur l'état final enregistré par FUMBBL.

## Production : https://fv.bb-tournament.eu

Hébergé sur AWS (même compte que bb-online-tournament, zone Route53 `bb-tournament.eu`) par l'app CDK
de `infra/` : S3 privé + CloudFront + certificat ACM (us-east-1) + enregistrements A/AAAA `fv`.
CloudFront relaie aussi `/ffb-ws` vers `ws://fumbbl.com:22223/command` (WebSocket), ce qui remplace
`server/relay.mjs` en production.

```bash
npm run build
cd infra && npm install && CDK_DEFAULT_REGION=eu-central-1 npx cdk deploy --all
```

## Hébergement web (https) ailleurs

Les navigateurs interdisent `ws://` depuis une page `https`, et le port `wss` de FUMBBL (22224) a
actuellement un certificat expiré. En https l'application passe donc par le relais `/ffb-ws` :

```bash
npm run build && PORT=8080 node server/relay.mjs   # derrière un reverse proxy https (Caddy, nginx…)
```

Les replays HTTP et les listes fonctionnent sans relais. Une URL WebSocket personnalisée peut être saisie
dans les Réglages. Sous-dossier : `BASE_PATH=/fumbbl/ npm run build`.

## APK Android

- **Le plus simple** : ouvrir l'application dans Chrome Android → menu → « Installer l'application ».
- **APK natif (Capacitor)**, nécessite Android Studio / SDK + JDK 21 :
  ```bash
  npm run build
  npx cap add android
  # autoriser ws:// en clair : ajouter android:usesCleartextTraffic="true" sur <application>
  #   dans android/app/src/main/AndroidManifest.xml
  npx cap sync android && npx cap open android
  ```
  Le workflow `.github/workflows/android.yml` produit un APK de debug sur GitHub Actions.

## Limites connues

- Le mode spectateur temps réel (compte FUMBBL) n'a pas pu être testé avec de vrais identifiants.
- Direct sur téléphone : une page web ne peut pas garder le WebSocket ouvert en arrière-plan (le système la
  suspend). L'application garde l'écran allumé pendant le direct, détecte les connexions mortes (pings toutes
  les 5 s) et se reconnecte automatiquement dès qu'on revient sur l'application.
- Le journal traduit les événements les plus courants ; les plus rares sont ignorés (l'état du terrain,
  lui, est complet).
- Pas d'animation des trajectoires de passe/rebond (le ballon saute de case en case).

Les icônes de dés de blocage (`public/ffb/`) viennent de [christerk/ffb](https://github.com/christerk/ffb) (licence MIT).

Application non officielle, sans lien avec FUMBBL.
