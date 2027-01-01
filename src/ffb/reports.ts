import type { GameInfo } from './model';
import type { Report, ServerCommand } from './types';

export type LogKind = 'info' | 'roll-ok' | 'roll-fail' | 'turn' | 'td' | 'injury' | 'title';
export interface LogLine { index: number; text: string; kind: LogKind; home?: boolean }

const ACTIONS: Record<string, string> = {
  move: 'Mouvement', block: 'Blocage', blitz: 'Blitz', blitzMove: 'Blitz', foul: 'Agression', foulMove: 'Agression',
  pass: 'Passe', passMove: 'Passe', handOver: 'Transmission', handOverMove: 'Transmission', standUp: 'Se relève',
  standUpBlitz: 'Se relève (Blitz)', throwTeamMate: 'Lancer de coéquipier', throwTeamMateMove: 'Lancer de coéquipier',
  kickTeamMate: 'Botter un coéquipier', kickTeamMateMove: 'Botter un coéquipier', gaze: 'Regard hypnotique',
  gazeMove: 'Regard hypnotique', multipleBlock: 'Blocage multiple', hailMaryPass: 'Passe désespérée',
  stab: 'Poignard', chainsaw: 'Tronçonneuse', projectileVomit: 'Vomissement', removeConfusion: 'Fin de confusion',
  secureTheBall: 'Sécuriser le ballon', punt: 'Dégagement',
};

const BLOCK: Record<string, string> = {
  SKULL: 'Crâne', 'BOTH DOWN': 'Les deux à terre', PUSHBACK: 'Repoussé', 'POW/PUSH': 'Défenseur trébuche', POW: 'Défenseur à terre',
};

const INJ: Record<number, string> = { 4: 'Sonné', 5: 'K.O.', 6: 'Blessé (BH)', 7: 'Blessure grave', 8: 'MORT' };

const dice = (a: any) => Array.isArray(a) ? a.join('+') : String(a ?? '');

function roll(r: Report, info: GameInfo, label: string): { text: string; kind: LogKind } {
  const who = info.playerName(r.playerId);
  const ok = !!r.successful;
  const rr = r.reRolled ? ' (relance)' : '';
  const min = r.minimumRoll ? ` (${r.minimumRoll}+)` : '';
  return { text: `${label} de ${who} : ${r.roll}${min} — ${ok ? 'réussi' : 'raté'}${rr}`, kind: ok ? 'roll-ok' : 'roll-fail' };
}

function teamName(info: GameInfo, teamId: string | null | undefined) {
  if (!teamId) return '?';
  return teamId === info.home.teamId ? info.home.teamName : teamId === info.away.teamId ? info.away.teamName : teamId;
}

function isHomePlayer(info: GameInfo, id?: string | null) {
  return id ? info.players.get(id)?.home : undefined;
}

export function formatReport(r: Report, info: GameInfo): { text: string; kind: LogKind; home?: boolean } | null {
  const n = (id: any) => info.playerName(id);
  switch (r.reportId) {
    case 'startHalf': return { text: r.half > 2 ? 'Prolongations' : `Début de la ${r.half === 1 ? '1re' : '2e'} mi-temps`, kind: 'title' };
    case 'weather': return { text: `Météo : ${r.weather} (${dice(r.weatherRoll)})`, kind: 'info' };
    case 'coinThrow': return { text: `Pile ou face : ${r.coinThrowHeads ? 'Pile' : 'Face'} — ${r.coach} avait choisi ${r.coinChoiceHeads ? 'Pile' : 'Face'}`, kind: 'info' };
    case 'receiveChoice': return { text: `${teamName(info, r.teamId)} choisit de ${r.receiveChoice ? 'recevoir' : 'botter'}`, kind: 'info' };
    case 'kickoffResult': return { text: `Coup d'envoi : ${r.kickoffResult} (${dice(r.kickoffRoll)})`, kind: 'title' };
    case 'kickoffScatter': return { text: `Le ballon dévie vers ${r.scatterDirection} de ${r.rollScatterDistance} case(s)`, kind: 'info' };
    case 'fanFactor': return { text: `${teamName(info, r.teamId)} : facteur de popularité ${r.dedicatedFansResult}`, kind: 'info' };
    case 'playerAction': {
      const a = ACTIONS[r.playerAction] ?? r.playerAction;
      return { text: `${n(r.actingPlayerId)} : ${a}`, kind: 'info', home: isHomePlayer(info, r.actingPlayerId) };
    }
    case 'block': return { text: `Blocage sur ${n(r.defenderId)}`, kind: 'info' };
    case 'blockRoll': return { text: `Dés de blocage : ${(r.blockRoll ?? []).map((d: number) => ['', 'Crâne', 'Deux à terre', 'Repoussé', 'Repoussé', 'Trébuche', 'À terre'][d] ?? d).join(' / ')}`, kind: 'info' };
    case 'blockChoice': return { text: `Résultat choisi : ${BLOCK[r.blockResult] ?? r.blockResult}`, kind: r.blockResult === 'SKULL' ? 'roll-fail' : 'roll-ok' };
    case 'dodgeRoll': return roll(r, info, 'Esquive');
    case 'goForItRoll': return roll(r, info, 'Foncer');
    case 'pickUpRoll': return roll(r, info, 'Ramassage');
    case 'catchRoll': return roll(r, info, 'Réception');
    case 'interceptionRoll': return roll(r, info, 'Interception');
    case 'jumpRoll': case 'leapRoll': return roll(r, info, 'Saut');
    case 'confusionRoll': return roll(r, info, r.confusionSkill ?? 'Confusion');
    case 'boneHeadRoll': return roll(r, info, 'Cerveau lent');
    case 'reallyStupidRoll': return roll(r, info, 'Gros débile');
    case 'wildAnimalRoll': return roll(r, info, 'Animal sauvage');
    case 'foulAppearanceRoll': return roll(r, info, 'Répulsion');
    case 'dauntlessRoll': return roll(r, info, 'Intrépidité');
    case 'standUpRoll': return roll(r, info, 'Se relever');
    case 'regenerationRoll': return roll(r, info, 'Régénération');
    case 'passRoll': {
      const res = r.passResult ?? (r.successful ? 'accurate' : 'fumble');
      return { text: `Passe de ${n(r.playerId)} : ${r.roll} — ${res}`, kind: r.successful ? 'roll-ok' : 'roll-fail' };
    }
    case 'reRoll': return { text: `Relance (${r.reRollSource}) pour ${n(r.playerId)}`, kind: 'info' };
    case 'skillUse': return r.used ? { text: `${n(r.playerId)} utilise ${r.skill}`, kind: 'info' } : null;
    case 'pushback': return { text: `${n(r.defenderId)} est repoussé`, kind: 'info' };
    case 'scatterBall': return { text: `Le ballon rebondit : ${(r.directionArray ?? []).join(', ')}`, kind: 'info' };
    case 'handOver': return { text: `Transmission vers ${n(r.catcherId)}`, kind: 'info' };
    case 'foul': return { text: `Agression sur ${n(r.defenderId)}`, kind: 'info' };
    case 'referee': return r.foulingPlayerBanned ? { text: `L'arbitre a vu l'agression : joueur expulsé !`, kind: 'roll-fail' } : { text: `L'arbitre n'a rien vu`, kind: 'info' };
    case 'injury': {
      const armour = r.armorBroken ? `armure percée (${dice(r.armorRoll)})` : `armure tient (${dice(r.armorRoll)})`;
      const inj = r.armorBroken && r.injury ? ` → ${INJ[r.injury] ?? r.injury} (${dice(r.injuryRoll)})` : '';
      const cas = r.seriousInjury ? ` — ${r.seriousInjury}` : '';
      return { text: `${n(r.defenderId)} : ${armour}${inj}${cas}`, kind: r.armorBroken ? 'injury' : 'info' };
    }
    case 'apothecaryRoll': return { text: `Apothicaire pour ${n(r.playerId)}`, kind: 'info' };
    case 'turnEnd': {
      if (r.playerIdTouchdown) return { text: `TOUCHDOWN de ${n(r.playerIdTouchdown)} !`, kind: 'td', home: isHomePlayer(info, r.playerIdTouchdown) };
      return null;
    }
    case 'animalSavagery': return { text: `${n(r.attackerId)} s'en prend à ${n(r.defenderId)} (Sauvagerie)`, kind: 'roll-fail' };
    case 'cheeringFans': return { text: `Supporters en délire : ${r.rollHome} / ${r.rollAway}`, kind: 'info' };
    case 'argueTheCall': return { text: `Contestation de ${n(r.playerId)} : ${r.roll} — ${r.successful ? 'réussie' : 'échouée'}`, kind: r.successful ? 'roll-ok' : 'roll-fail' };
    case 'mostValuablePlayers': return { text: `MVP : ${[...(r.playerIdsHome ?? []), ...(r.playerIdsAway ?? [])].map(n).join(', ')}`, kind: 'title' };
    case 'winnings': return { text: `Gains : ${r.winningsHome} / ${r.winningsAway}`, kind: 'info' };
    case 'stallerDetected': return { text: `${n(r.playerId)} est soupçonné de temporiser`, kind: 'info' };
    case 'throwAtStallingPlayer': return { text: `Le public lance un objet sur ${n(r.playerId)} : ${r.successful ? 'touché' : 'raté'}`, kind: 'info' };
    case 'playerEvent': return { text: `${n(r.playerId)} ${r.message}`, kind: 'info' };
    case 'fumblrResultUpload': case 'fumbblResultUpload': return { text: r.uploadStatus ?? 'Résultat envoyé', kind: 'info' };
    case 'timeoutEnforced': return { text: `Temps écoulé !`, kind: 'roll-fail' };
    case 'concession': return { text: `Abandon de ${teamName(info, r.teamId)}`, kind: 'roll-fail' };
    default: return null;
  }
}

export function formatReports(cmd: ServerCommand, info: GameInfo): Omit<LogLine, 'index'>[] {
  const out: Omit<LogLine, 'index'>[] = [];
  for (const r of uniqueReports(cmd.reportList?.reports ?? [])) {
    const f = formatReport(r, info);
    if (f) out.push(f);
  }
  for (const ch of cmd.modelChangeList?.modelChangeArray ?? []) {
    if (ch.modelChangeId === 'turnDataSetTurnNr' && ch.modelChangeValue > 0) {
      const home = ch.modelChangeKey === 'home';
      out.push({ text: `Tour ${ch.modelChangeValue} — ${info.team(home).teamName}`, kind: 'turn', home });
    }
  }
  if (cmd.netCommandId === 'serverTalk' && Array.isArray(cmd.talks)) {
    for (const t of cmd.talks) out.push({ text: `${cmd.coach ? cmd.coach + ' : ' : ''}${t}`, kind: 'info' });
  }
  return out;
}

/** The server sometimes repeats the exact same report inside one command (e.g. injuries). */
export function uniqueReports(reports: Report[]): Report[] {
  const seen = new Set<string>();
  return reports.filter(r => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; });
}
