type Attrs = Record<string, any> | null;
type Child = Node | string | number | null | undefined | false | Child[];

/** Tiny hyperscript helper: h('div.cls#id', {onclick}, children...) */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K | string, attrs?: Attrs, ...children: Child[]): HTMLElement {
  const [name, ...rest] = tag.split(/(?=[.#])/);
  const el = document.createElement(name || 'div');
  for (const r of rest) {
    if (r[0] === '.') el.classList.add(r.slice(1));
    else if (r[0] === '#') el.id = r.slice(1);
  }
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'class') el.className += ' ' + v;
      else if (k in el && typeof v !== 'string') (el as any)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: HTMLElement, ...children: Child[]) {
  el.replaceChildren();
  append(el, children);
  return el;
}

let toastTimer: number | undefined;
export function toast(msg: string, ms = 3000) {
  let el = document.getElementById('toast');
  if (!el) { el = h('div#toast'); document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), ms);
}

export function spinner(text = 'Chargement…') {
  return h('div.loading', null, h('div.spin'), h('span', null, text));
}

export function fmtSize(bytes: number) {
  return bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} Mo` : `${Math.max(1, Math.round(bytes / 1024))} Ko`;
}

export function online() { return navigator.onLine; }

/** Long press on touch screens (with a short vibration), plain click with a mouse. */
export function longPress(el: HTMLElement, onLong: () => void, onMouseClick?: () => void, ms = 450) {
  let timer: number | undefined;
  let start: { x: number; y: number } | null = null;
  let fired = false;
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('pointerdown', e => {
    fired = false; start = { x: e.clientX, y: e.clientY };
    window.clearTimeout(timer);
    if (e.pointerType !== 'mouse') timer = window.setTimeout(() => { fired = true; navigator.vibrate?.(15); onLong(); }, ms);
  });
  el.addEventListener('pointermove', e => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) window.clearTimeout(timer);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => window.clearTimeout(timer));
  el.addEventListener('click', e => {
    if (fired) { fired = false; e.preventDefault(); return; }
    if ((e as PointerEvent).pointerType === 'mouse' || (e as PointerEvent).pointerType === '') onMouseClick?.();
  });
}
