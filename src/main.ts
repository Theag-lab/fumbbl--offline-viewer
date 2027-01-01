import './style.css';
import { Replayer } from './ffb/replayer';
import type { ReplayFile } from './ffb/types';
import { LiveSession, type ChatLine } from './live';
import { md5Hex } from './ffb/auth';
import { settings } from './settings';
import { library } from './storage/db';
import { fetchReplay, loadSaved, saveReplay } from './storage/replays';
import { clear, h, spinner, toast } from './ui/dom';
import { renderCoach } from './ui/coach';
import { renderGroup } from './ui/groups';
import { renderHome } from './ui/home';
import { renderLibrary } from './ui/library';
import { renderSettings } from './ui/settings';
import { Viewer } from './ui/viewer';

const app = document.getElementById('app')!;
const view = h('main.view');
const offlineBanner = h('div.offline', { hidden: navigator.onLine }, 'Hors connexion — seuls les replays de la bibliothèque sont disponibles.');

let cleanup: (() => void) | null = null;

function nav(active: string) {
  const items: [string, string, string][] = [['#/live', 'Matchs', 'home'], ['#/library', 'Bibliothèque', 'library'], ['#/settings', 'Réglages', 'settings']];
  return h('nav.topnav', null,
    h('a.brand', { href: '#/live' }, h('img', { src: `${import.meta.env.BASE_URL}icon.svg`, alt: '' }), 'FUMBBL Replay'),
    h('div.links', null, items.map(([href, label, id]) => h('a' + (id === active ? '.active' : ''), { href }, label))));
}

function shell(active: string) {
  clear(app, nav(active), offlineBanner, view);
}

/** The live view needs a FUMBBL account: spectating is reserved to logged in coaches. */
function loginView(onDone: () => void) {
  const coach = h('input', { autocomplete: 'username', placeholder: 'Nom de coach FUMBBL', value: settings.get().coach }) as HTMLInputElement;
  const pwd = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Mot de passe FUMBBL' }) as HTMLInputElement;
  clear(view, h('form.settings.login', {
    onsubmit: (e: Event) => {
      e.preventDefault();
      if (!coach.value.trim() || !pwd.value) return toast('Coach et mot de passe requis');
      settings.set({ coach: coach.value.trim(), md5Password: md5Hex(pwd.value) });
      onDone();
    },
  },
    h('h2', null, 'Regarder en direct'),
    h('p.muted', null, 'Le mode spectateur du serveur FUMBBL est réservé aux coachs connectés. Le mot de passe n’est jamais stocké en clair : seule son empreinte reste sur cet appareil (comme le client officiel).'),
    h('label', null, 'Coach', coach), h('label', null, 'Mot de passe', pwd),
    h('div', null, h('button.btn.primary', { type: 'submit' }, 'Se connecter et regarder'), ' ', h('a.btn', { href: '#/live' }, 'Annuler'))));
  coach.value ? pwd.focus() : coach.focus();
}

function errorView(msg: string, back = '#/live') {
  clear(view, h('div.error-box', null, h('p.error', null, msg), h('a.btn', { href: back }, '← Retour')));
}

function openReplay(file: ReplayFile, opts: ConstructorParameters<typeof Viewer>[2]) {
  const replayer = new Replayer(file.game, file.gameLog.commandArray);
  const v = new Viewer(view, replayer, opts);
  cleanup = () => v.destroy();
}

async function route() {
  cleanup?.(); cleanup = null;
  const [, page = 'live', arg] = location.hash.replace(/^#/, '').replace(/[?].*$/, '').split('/');
  document.body.classList.toggle('viewing', ['replay', 'saved', 'live-game'].includes(page) || (page === 'live' && !!arg));

  if (page === 'library') { shell('library'); return renderLibrary(view); }
  if (page === 'settings') { shell('settings'); return renderSettings(view); }
  if (page === 'coach' && arg) { shell('home'); return renderCoach(view, decodeURIComponent(arg)); }
  if (page === 'group' && arg) { shell('home'); return renderGroup(view, parseInt(arg, 10)); }

  if (page === 'saved' && arg) {
    shell('library');
    clear(view, spinner('Ouverture du replay…'));
    try { openReplay(await loadSaved(decodeURIComponent(arg)), { saved: true }); }
    catch (e) { errorView((e as Error).message, '#/library'); }
    return;
  }

  if (page === 'replay' && arg) {
    shell('home');
    const id = parseInt(arg, 10);
    // prefer the offline copy if we have one
    const saved = await library.get(`r${id}`).catch(() => undefined);
    if (saved) {
      clear(view, spinner('Ouverture du replay hors ligne…'));
      try { return openReplay(await loadSaved(saved.key), { saved: true }); } catch { /* fall through to network */ }
    }
    const status = h('span', null, 'Téléchargement…');
    clear(view, h('div.loading', null, h('div.spin'), status));
    try {
      const { file, gz } = await fetchReplay(id, msg => { status.textContent = msg; });
      if (location.hash !== `#/replay/${arg}`) return;
      openReplay(file, { onSave: async () => { await saveReplay(file, gz, id); } });
    } catch (e) {
      errorView(`Impossible de charger le replay ${id} : ${(e as Error).message}`);
    }
    return;
  }

  if (page === 'live' && arg) {
    shell('home');
    const gameId = parseInt(arg, 10);
    if (!LiveSession.hasCredentials()) return loginView(() => route());
    const status = h('span', null, 'Connexion au match…');
    clear(view, h('div.loading', null, h('div.spin'), status));
    let viewer: Viewer | null = null;
    const chatHistory: ChatLine[] = [];   // kept across reconnections
    let lastStatus = '';
    let spectators: number | undefined;
    let people: [string[], string[]] = [[], []];
    const session: LiveSession = new LiveSession(gameId, {
      onReady: r => {
        const reconnect = !!viewer;
        viewer?.destroy();
        viewer = new Viewer(view, r, { live: true, startAtEnd: true, onSendChat: text => session.sendChat(text) });
        if (reconnect) chatHistory.push({ coach: null, text: 'Reconnecté au match', kind: 'info' });
        for (const c of chatHistory.slice(-300)) viewer.addChat(c.coach, c.text, c.kind);
        viewer.setLiveStatus(lastStatus, spectators);
        viewer.setPeople(...people);
      },
      onAction: () => viewer?.liveAction(),
      onPeople: (players, specs) => { people = [players, specs]; viewer?.setPeople(players, specs); },
      onChat: c => { chatHistory.push(c); viewer?.addChat(c.coach, c.text, c.kind); },
      onStatus: (msg, n) => {
        lastStatus = msg; if (n != null) spectators = n;
        if (viewer) viewer.setLiveStatus(msg, n); else status.textContent = msg;
      },
      onError: msg => {
        if (viewer) toast(msg, 6000);
        else clear(view, h('div.error-box', null, h('p.error', null, msg),
          h('a.btn', { href: '#/settings' }, 'Vérifier mes identifiants'), ' ', h('a.btn', { href: '#/live' }, '← Retour')));
      },
    });
    cleanup = () => { session.stop(); viewer?.destroy(); };
    session.start().catch(e => errorView((e as Error).message));
    return;
  }

  shell('home');
  renderHome(view, ['live', 'groups', 'search'].includes(page) ? page : 'live');
}

window.addEventListener('hashchange', route);
window.addEventListener('online', () => { offlineBanner.hidden = true; });
window.addEventListener('offline', () => { offlineBanner.hidden = false; });
route();
