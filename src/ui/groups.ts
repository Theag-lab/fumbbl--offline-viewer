import { api } from '../api';
import { categorize, groupName, groupRecentMatches, isFollowed, parseGroupInput, setFollowed } from '../groups';
import { settings } from '../settings';
import { clear, h, spinner, toast } from './dom';
import { liveCard, matchCard, savedIds } from './home';

/** "Ligues" tab: followed leagues + add one by id or FUMBBL link. */
export function renderGroupList(body: HTMLElement) {
  const input = h('input', { type: 'search', placeholder: 'N° ou lien du groupe FUMBBL (…group=18934)' }) as HTMLInputElement;
  const add = async (e: Event) => {
    e.preventDefault();
    const id = parseGroupInput(input.value);
    if (!id) return toast('Numéro ou lien de groupe non reconnu');
    try {
      const name = await groupName(id);
      setFollowed({ id, name }, true);
      renderGroupList(body);
      toast(`${name} ajoutée`);
    } catch (err) { toast(`Groupe ${id} introuvable : ${(err as Error).message}`); }
  };
  const followed = settings.get().followedGroups;
  clear(body,
    h('p.muted', null, 'Les ligues suivies apparaissent en premier dans « En direct ». Ouvrez une ligue pour voir ses matchs en cours et ses derniers matchs joués.'),
    h('form.open-id', { onsubmit: add }, input, h('button.btn.primary', { type: 'submit' }, 'Suivre')),
    followed.length
      ? h('ul.list.groups', null, followed.map(g => h('li', null,
        h('a.link', { href: `#/group/${g.id}` }, g.name),
        h('button.btn.small', { onclick: () => { setFollowed(g, false); renderGroupList(body); } }, 'Retirer'))))
      : h('p.empty', null, 'Aucune ligue suivie.'));
}

/** League page: running matches and latest finished matches of a FUMBBL group. */
export async function renderGroup(root: HTMLElement, id: number) {
  clear(root, spinner('Ligue…'));
  let name: string;
  try { name = await groupName(id); }
  catch (e) { return clear(root, h('p.error', null, `Groupe ${id} introuvable : ${(e as Error).message}`), h('a.btn', { href: '#/groups' }, '← Ligues')); }

  const followBtn = h('button.star' + (isFollowed(id) ? '.on' : ''), {
    title: 'Suivre cette ligue',
    onclick: () => {
      const on = !isFollowed(id);
      setFollowed({ id, name }, on);
      followBtn.textContent = on ? '★' : '☆';
      followBtn.classList.toggle('on', on);
    },
  }, isFollowed(id) ? '★' : '☆');
  const live = h('div', null, spinner('Matchs en cours…'));
  const recent = h('ul.cards');
  const recentStatus = h('p.muted', null, 'Recherche des derniers matchs…');
  const more = h('button.btn', { hidden: true }, 'Voir plus');

  clear(root,
    h('a.link', { href: '#/groups' }, '← Ligues'),
    h('div.toolbar', null,
      h('h2.group-title', null, followBtn, name),
      h('a.btn.small', { href: `https://fumbbl.com/p/group?op=view&group=${id}`, target: '_blank', rel: 'noopener' }, 'FUMBBL ↗')),
    h('h3', null, 'En cours'), live,
    h('h3', null, 'Derniers matchs joués'), recentStatus, recent, h('div.more', null, more));

  // running matches of the league
  try {
    const cats = await categorize(await api.current());
    const mine = cats.find(c => c.groupId === id)?.matches ?? [];
    clear(live, mine.length ? h('ul.cards', null, mine.map(liveCard)) : h('p.cat-empty', null, 'Aucun match en cours.'));
  } catch (e) { clear(live, h('p.error', null, (e as Error).message)); }

  // finished matches, newest first (walks the global match list)
  const saved = await savedIds();
  let before: number | undefined;
  let total = 0;
  const load = async () => {
    more.hidden = true;
    recentStatus.textContent = 'Recherche des derniers matchs…';
    try {
      const r = await groupRecentMatches(id, { want: 15, beforeId: before, maxPages: 6 });
      for (const m of r.matches) recent.appendChild(matchCard(m, saved));
      total += r.matches.length;
      before = r.nextBeforeId ?? undefined;
      recentStatus.textContent = total ? '' : 'Aucun match trouvé récemment.';
      recentStatus.hidden = !recentStatus.textContent;
      more.hidden = !before;
    } catch (e) { recentStatus.textContent = `Erreur : ${(e as Error).message}`; }
  };
  more.addEventListener('click', load);
  await load();
}
