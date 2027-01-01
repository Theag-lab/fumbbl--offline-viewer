import { DIRECT_WS, md5Hex, wsUrl } from '../ffb/net';
import { settings } from '../settings';
import { clear, h, toast } from './dom';

export function renderSettings(root: HTMLElement) {
  const s = settings.get();
  const coach = h('input', { value: s.coach, autocomplete: 'username', placeholder: 'Nom de coach FUMBBL' }) as HTMLInputElement;
  const pwd = h('input', { type: 'password', autocomplete: 'current-password', placeholder: s.md5Password ? '•••••• (enregistré)' : 'Mot de passe FUMBBL' }) as HTMLInputElement;
  const ws = h('input', { value: s.wsUrl, placeholder: `Automatique (${wsUrl()})` }) as HTMLInputElement;
  const orient = h('select', null,
    ([['auto', 'Automatique'], ['horizontal', 'Horizontal'], ['vertical', 'Vertical (portrait)']] as const)
      .map(([v, l]) => h('option', { value: v, selected: s.orientation === v }, l))) as HTMLSelectElement;

  const save = (e: Event) => {
    e.preventDefault();
    settings.set({
      coach: coach.value.trim(),
      md5Password: pwd.value ? md5Hex(pwd.value) : s.md5Password,
      wsUrl: ws.value.trim(),
      orientation: orient.value as any,
    });
    pwd.value = '';
    toast('Réglages enregistrés');
    renderSettings(root);
  };

  clear(root,
    h('h2', null, 'Réglages'),
    h('form.settings', { onsubmit: save },
      h('fieldset', null,
        h('legend', null, 'Affichage'),
        h('label', null, 'Orientation du terrain', orient)),
      h('fieldset', null,
        h('legend', null, 'Compte FUMBBL (matchs en direct)'),
        h('p.muted', null, 'Le direct utilise le mode spectateur du serveur FUMBBL, réservé aux coachs connectés. Vous pourrez aussi écrire dans le chat des spectateurs.'),
        h('label', null, 'Coach', coach),
        h('label', null, 'Mot de passe', pwd),
        h('p.muted', null, 'Le mot de passe n’est jamais stocké en clair : seule son empreinte MD5 (comme le client officiel) est gardée sur cet appareil, et sert uniquement à répondre au défi du serveur FUMBBL.'),
        s.md5Password ? h('button.btn.small.danger', { type: 'button', onclick: () => { settings.set({ md5Password: '' }); renderSettings(root); } }, 'Oublier le mot de passe') : null),
      h('fieldset', null,
        h('legend', null, 'Avancé'),
        h('label', null, 'Serveur WebSocket FFB', ws),
        h('p.muted', null, `Par défaut : ${DIRECT_WS} en http/application Android ; relais « /ffb-ws » quand l’application est servie en https (les navigateurs bloquent ws:// depuis une page https).`)),
      h('button.btn.primary', { type: 'submit' }, 'Enregistrer')),
    h('section.about', null,
      h('h3', null, 'À propos'),
      h('p', null, 'Visionneuse non officielle de matchs FUMBBL. Données : API publique fumbbl.com et serveur de jeu FFB ',
        h('a', { href: 'https://github.com/christerk/ffb', target: '_blank', rel: 'noopener' }, '(christerk/ffb)'), '. Icônes de dés : christerk/ffb (licence MIT).')),
  );
}
