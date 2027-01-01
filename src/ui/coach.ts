import { api, divisionName, rosterName, type Match } from '../api';
import { library } from '../storage/db';
import { downloadForOffline } from '../storage/replays';
import { clear, h, spinner, toast } from './dom';

const PAGE = 25;

/** Coach page: latest matches, newest first, with single and bulk replay download. */
export async function renderCoach(root: HTMLElement, coach: string) {
  clear(root, spinner(`Matchs de ${coach}…`));
  let matches: Match[];
  try {
    matches = await api.coachMatches(coach);
  } catch (e) {
    return clear(root, h('p.error', null, `Impossible de charger les matchs de ${coach} : ${(e as Error).message}`),
      h('a.btn', { href: '#/search' }, '← Rechercher un coach'));
  }
  const saved = new Set((await library.list().catch(() => [])).map(s => s.replayId ?? -1));
  let shown = 0;
  let exhausted = matches.length === 0;

  const list = h('ul.cards');
  const more = h('button.btn', { onclick: () => showMore() }, 'Voir plus');
  const bulkCount = h('select', { 'aria-label': 'Nombre de matchs' },
    [5, 10, 20, 50].map(n => h('option', { value: n, selected: n === 10 }, `${n} derniers`))) as HTMLSelectElement;
  const bulkBtn = h('button.btn.primary', { onclick: () => bulk() }, '⬇ Télécharger') as HTMLButtonElement;
  const bulkStatus = h('span.muted');

  const record = { w: 0, d: 0, l: 0 };
  for (const m of matches) {
    const r = resultFor(m, coach);
    if (r === 'V') record.w++; else if (r === 'N') record.d++; else if (r === 'D') record.l++;
  }

  clear(root,
    h('a.link', { href: '#/search' }, '← Rechercher un coach'),
    h('div.toolbar', null,
      h('h2', null, coach),
      h('a.btn.small', { href: `https://fumbbl.com/~${encodeURIComponent(coach)}`, target: '_blank', rel: 'noopener' }, 'Profil FUMBBL ↗')),
    h('p.muted', null, matches.length
      ? `${matches.length}${matches.length >= 250 ? '+' : ''} matchs, du plus récent au plus ancien · ${record.w} V / ${record.d} N / ${record.l} D`
      : 'Aucun match trouvé pour ce coach.'),
    matches.length ? h('div.bulk', null, 'Hors connexion :', bulkCount, bulkBtn, bulkStatus) : null,
    list,
    h('div.more', null, more),
  );
  showMore();

  async function showMore() {
    if (shown + PAGE > matches.length && !exhausted) {
      more.textContent = 'Chargement…';
      try {
        const older = await api.coachMatches(coach, matches[matches.length - 1].id);
        const known = new Set(matches.map(m => m.id));
        const fresh = older.filter(m => !known.has(m.id));
        if (!fresh.length) exhausted = true;
        matches.push(...fresh);
      } catch { exhausted = true; }
    }
    const next = matches.slice(shown, shown + PAGE);
    for (const m of next) list.appendChild(coachMatchCard(m, coach, saved));
    shown += next.length;
    more.textContent = 'Voir plus';
    more.hidden = shown >= matches.length && exhausted;
  }

  async function bulk() {
    const n = Number(bulkCount.value);
    const todo = matches.slice(0, n).filter(m => m.replayId && !saved.has(m.replayId));
    if (!todo.length) { toast(`Les ${n} derniers matchs sont déjà hors ligne`); return; }
    bulkBtn.disabled = true;
    let ok = 0, failed = 0;
    for (const [i, m] of todo.entries()) {
      bulkStatus.textContent = `${i + 1}/${todo.length} : ${m.team1.name} - ${m.team2.name}`;
      try {
        await downloadForOffline(m.replayId);
        saved.add(m.replayId); ok++;
        const btn = list.querySelector(`[data-replay="${m.replayId}"]`) as HTMLButtonElement | null;
        if (btn) { btn.disabled = true; btn.textContent = '✓ Hors ligne'; }
      } catch { failed++; }
    }
    bulkStatus.textContent = `${ok} téléchargé(s)${failed ? `, ${failed} échec(s)` : ''}. Voir la Bibliothèque.`;
    bulkBtn.disabled = false;
  }
}

function resultFor(m: Match, coach: string): 'V' | 'N' | 'D' | '' {
  const lc = coach.toLowerCase();
  const me = m.team1.coach?.name?.toLowerCase() === lc ? m.team1 : m.team2.coach?.name?.toLowerCase() === lc ? m.team2 : null;
  if (!me) return '';
  const them = me === m.team1 ? m.team2 : m.team1;
  return me.score > them.score ? 'V' : me.score < them.score ? 'D' : 'N';
}

function coachMatchCard(m: Match, coach: string, saved: Set<number>) {
  const lc = coach.toLowerCase();
  const meIs1 = m.team1.coach?.name?.toLowerCase() === lc;
  const me = meIs1 ? m.team1 : m.team2;
  const them = meIs1 ? m.team2 : m.team1;
  const res = resultFor(m, coach);
  const has = saved.has(m.replayId);
  const dl = h('button.btn.small', {
    'data-replay': m.replayId, disabled: has || !m.replayId,
    onclick: async (e: Event) => {
      const btn = e.currentTarget as HTMLButtonElement;
      btn.disabled = true; btn.textContent = '…';
      try {
        await downloadForOffline(m.replayId);
        saved.add(m.replayId); btn.textContent = '✓ Hors ligne';
      } catch (err) { btn.disabled = false; btn.textContent = '⬇ Télécharger'; toast((err as Error).message, 5000); }
    },
  }, !m.replayId ? 'Pas de replay' : has ? '✓ Hors ligne' : '⬇ Télécharger');

  return h('li.card.cm', null,
    h('a.card-main', { href: m.replayId ? `#/replay/${m.replayId}` : undefined },
      h('div.coach-match', null,
        h('span.result.r' + (res || 'x'), null, res || '·'),
        h('div.cm-body', null,
          h('div.cm-line', null,
            h('strong', null, me.name), h('span.cm-score', null, `${me.score} - ${them.score}`), h('strong', null, them.name)),
          h('small.muted', null, `${rosterName(me)} vs ${rosterName(them)} (${them.coach?.name ?? '?'})`))),
      h('div.meta', null, `${m.date} ${m.time?.slice(0, 5) ?? ''} · ${divisionName(m)}${m.conceded && m.conceded !== 'None' ? ' · abandon' : ''}`)),
    h('div.card-actions', null, dl));
}
