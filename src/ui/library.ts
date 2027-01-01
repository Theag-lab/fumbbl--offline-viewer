import { library } from '../storage/db';
import { exportSaved, importFile } from '../storage/replays';
import { clear, fmtSize, h, spinner, toast } from './dom';

export async function renderLibrary(root: HTMLElement) {
  clear(root, spinner());
  const fileInput = h('input', {
    type: 'file', accept: '.gz,.json,application/gzip,application/json', hidden: true,
    onchange: async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try { await importFile(f); toast('Replay importé'); renderLibrary(root); }
      catch (e) { toast(`Import impossible : ${(e as Error).message}`, 5000); }
    },
  }) as HTMLInputElement;

  const items = await library.list().catch(() => []);
  const total = items.reduce((n, m) => n + m.size, 0);
  clear(root,
    h('div.toolbar', null,
      h('h2', null, 'Bibliothèque hors ligne'),
      h('button.btn', { onclick: () => fileInput.click() }, '📂 Importer un fichier'), fileInput),
    h('p.muted', null, `${items.length} replay(s) enregistré(s) (${fmtSize(total)}). Ils se lisent sans connexion.`),
    items.length
      ? h('ul.cards', null, items.map(m => h('li.card', null,
        h('a.card-main', { href: `#/saved/${encodeURIComponent(m.key)}` },
          h('div.match-line', null,
            h('div.team', null, h('div', null, h('strong', null, m.home), h('small', null, m.homeCoach))),
            h('div.score', null, `${m.scoreHome} - ${m.scoreAway}`, h('small', null, m.date)),
            h('div.team.right', null, h('div', null, h('strong', null, m.away), h('small', null, m.awayCoach)))),
          h('div.meta', null, `Replay ${m.replayId ?? m.gameId} · ${fmtSize(m.size)}`)),
        h('div.card-actions', null,
          h('button.btn.small', { onclick: () => exportSaved(m), title: 'Exporter le fichier' }, '⤓ Exporter'),
          h('button.btn.small.danger', {
            onclick: async () => {
              if (!confirm(`Supprimer « ${m.title} » de la bibliothèque ?`)) return;
              await library.remove(m.key); renderLibrary(root);
            },
          }, '🗑 Supprimer')),
      )))
      : h('div.empty', null,
        h('p', null, 'Aucun replay hors ligne pour l’instant.'),
        h('p.muted', null, 'Utilisez « ⬇ Télécharger » sur un match (onglets Récents ou Rechercher) ou dans la visionneuse.')),
  );
}
