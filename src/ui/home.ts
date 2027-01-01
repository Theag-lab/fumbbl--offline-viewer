import { api, divisionName, rosterName, type LiveMatch, type Match } from '../api';
import { categorize, isFollowed, setFollowed, type Category } from '../groups';
import { library } from '../storage/db';
import { downloadForOffline } from '../storage/replays';
import { clear, h, spinner, toast } from './dom';
import { renderGroupList } from './groups';

const CDN = 'https://fumbbl.com';

/** Parse "1978866", "https://fumbbl.com/ffblive.jnlp?replay=1978866", "...?id=4768232" etc. */
export function parseReplayInput(v: string): { replayId?: number; matchId?: number } | null {
  v = v.trim();
  if (/^\d+$/.test(v)) return { replayId: +v };
  const replay = v.match(/replay[=/](\d+)/i);
  if (replay) return { replayId: +replay[1] };
  const match = v.match(/(?:match|id)[=/](\d+)/i);
  if (match) return { matchId: +match[1] };
  return null;
}

export function renderHome(root: HTMLElement, tab: string) {
  const body = h('div.tab-body');
  const tabs: [string, string][] = [['live', 'En direct'], ['groups', 'Ligues'], ['search', 'Coachs']];
  const idInput = h('input', { type: 'search', placeholder: 'N° de replay ou lien FUMBBL', inputmode: 'text', 'aria-label': 'Numéro de replay' }) as HTMLInputElement;
  const openId = async (e: Event) => {
    e.preventDefault();
    const p = parseReplayInput(idInput.value);
    if (!p) return toast('Numéro ou lien non reconnu');
    if (p.replayId) location.hash = `#/replay/${p.replayId}`;
    else if (p.matchId) {
      try { const m = await api.match(p.matchId); location.hash = `#/replay/${m.replayId}`; }
      catch (err) { toast((err as Error).message); }
    }
  };
  clear(root,
    h('form.open-id', { onsubmit: openId }, idInput, h('button.btn.primary', { type: 'submit' }, 'Ouvrir')),
    h('nav.tabs', null, tabs.map(([id, label]) => h('a' + (id === tab ? '.active' : ''), { href: `#/${id}` }, label))),
    body,
  );
  if (tab === 'search') renderSearch(body);
  else if (tab === 'groups') renderGroupList(body);
  else renderLive(body);
}

async function renderLive(body: HTMLElement) {
  clear(body, spinner('Matchs en cours…'));
  try {
    const matches = await api.current();
    clear(body, spinner('Classement par ligue…'));
    const cats = await categorize(matches);
    const toolbar = h('div.toolbar', null,
      h('span.muted', null, `${matches.length} match${matches.length > 1 ? 's' : ''} en cours`),
      h('button.btn', { onclick: () => renderLive(body) }, '↻ Actualiser'));
    clear(body, toolbar, cats.length ? cats.map(c => categorySection(c, () => renderLive(body))) : h('p.empty', null, 'Aucun match en cours.'));
  } catch (e) {
    clear(body, h('p.error', null, `Impossible de charger les matchs en cours : ${(e as Error).message}`),
      h('p.muted', null, 'Hors connexion ? Vos replays téléchargés restent disponibles dans la Bibliothèque.'));
  }
}

/** One category of running matches: a league (FUMBBL group, can be followed) or a division. */
export function categorySection(c: Category, refresh: () => void) {
  const star = c.groupId ? h('button.star' + (c.followed ? '.on' : ''), {
    title: c.followed ? 'Ne plus suivre cette ligue' : 'Suivre cette ligue (affichée en premier)',
    onclick: () => { setFollowed({ id: c.groupId!, name: c.name }, !isFollowed(c.groupId!)); refresh(); },
  }, c.followed ? '★' : '☆') : null;
  return h('section.category' + (c.followed ? '.followed' : ''), null,
    h('header.cat-head', null, star,
      c.groupId ? h('a.cat-name', { href: `#/group/${c.groupId}` }, c.name) : h('span.cat-name', null, c.name),
      h('span.cat-count', null, String(c.matches.length)),
      c.groupId ? h('a.cat-more', { href: `#/group/${c.groupId}` }, 'Ligue ›') : null),
    c.matches.length ? h('ul.cards', null, c.matches.map(liveCard)) : h('p.cat-empty', null, 'Aucun match en cours.'));
}

export function liveCard(m: LiveMatch) {
  const home = m.teams.find(t => t.side === 'home') ?? m.teams[0];
  const away = m.teams.find(t => t.side === 'away') ?? m.teams[1];
  return h('li.card', null,
    h('a.card-main', { href: `#/live/${m.id}` },
      h('div.match-line', null,
        teamCell(home.name, home.coach, home.race, home.logo),
        h('div.score', null, `${home.score} - ${away.score}`, h('small', null, `MT ${m.half} · T${m.turn}`)),
        teamCell(away.name, away.coach, away.race, away.logo, true)),
      h('div.meta', null, h('span.live-dot', null, 'EN DIRECT'), ` ${m.division} · ${m.scheduler}`)),
  );
}

function teamCell(name: string, coach: string, race: string, logo?: string, right = false) {
  return h('div.team' + (right ? '.right' : ''), null,
    logo ? h('img.logo', { src: CDN + logo, alt: '', loading: 'lazy', onerror: (e: Event) => (e.target as HTMLElement).remove() }) : null,
    h('div', null, h('strong', null, name), h('small', null, `${coach} · ${race}`)));
}

export function matchCard(m: Match, saved: Set<number>) {
  const t1 = m.team1, t2 = m.team2;
  const has = saved.has(m.replayId);
  const dl = h('button.btn.small', {
    title: 'Télécharger pour hors connexion', disabled: has || !m.replayId,
    onclick: async (e: Event) => {
      const btn = e.currentTarget as HTMLButtonElement;
      btn.disabled = true; btn.textContent = '…';
      try {
        await downloadForOffline(m.replayId, msg => { btn.textContent = msg.length > 14 ? '…' : msg; });
        btn.textContent = '✓ Hors ligne'; saved.add(m.replayId);
        toast('Replay enregistré dans la bibliothèque');
      } catch (err) { btn.disabled = false; btn.textContent = '⬇'; toast((err as Error).message, 5000); }
    },
  }, has ? '✓ Hors ligne' : '⬇ Télécharger');
  return h('li.card', null,
    h('a.card-main', { href: m.replayId ? `#/replay/${m.replayId}` : undefined },
      h('div.match-line', null,
        teamCell(t1.name, t1.coach?.name ?? '', rosterName(t1)),
        h('div.score', null, `${t1.score} - ${t2.score}`, h('small', null, m.date)),
        teamCell(t2.name, t2.coach?.name ?? '', rosterName(t2), undefined, true)),
      h('div.meta', null, `${divisionName(m)}${m.conceded && m.conceded !== 'None' ? ' · abandon' : ''} · replay ${m.replayId || '—'}`)),
    h('div.card-actions', null, dl),
  );
}

export async function savedIds() {
  try { return new Set((await library.list()).map(s => s.replayId ?? -1)); } catch { return new Set<number>(); }
}

function renderSearch(body: HTMLElement) {
  const input = h('input', { type: 'search', placeholder: 'Nom du coach', autocomplete: 'off' }) as HTMLInputElement;
  const results = h('div.results');
  let timer: number | undefined;
  const search = () => {
    const q = input.value.trim();
    if (q.length < 2) return clear(results);
    window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      clear(results, spinner());
      try {
        const coaches = await api.searchCoach(q);
        clear(results, h('ul.list', null, coaches.map(c =>
          h('li', null, h('a.link', { href: `#/coach/${encodeURIComponent(c.name)}` }, c.name)))));
      } catch (e) { clear(results, h('p.error', null, (e as Error).message)); }
    }, 300);
  };
  input.addEventListener('input', search);
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && input.value.trim()) location.hash = `#/coach/${encodeURIComponent(input.value.trim())}`; });
  clear(body, h('div.search', null, input),
    h('p.muted', null, 'Tapez un nom de coach pour voir ses derniers matchs et télécharger leurs replays.'), results);
  input.focus();
}
