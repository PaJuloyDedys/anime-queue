// Localisation: English (default), Ukrainian, Russian.
//
// The Ukrainian text in the code is the key: t('Дивлюсь') returns the string in the current language.
// Adding a language = adding one more dictionary in locales/<code>.js and an entry in LANGS.
// Pages cache the chosen language in localStorage so module-level labels are correct on import;
// the background worker gets it from settings (see setLang in background.js).

import en from './locales/en.mjs';
import ru from './locales/ru.mjs';

export const LANGS = { en: 'English', uk: 'Українська', ru: 'Русский' };
const DICTS = { en, ru };

let lang = 'en';
try { lang = localStorage.getItem('aq-lang') || 'en'; } catch { /* service worker: no localStorage */ }

export const getLang = () => lang;

export function setLang(next) {
  lang = LANGS[next] ? next : 'en';
  try { localStorage.setItem('aq-lang', lang); } catch {}
  return lang;
}

export function t(key, vars) {
  let s = lang === 'uk' ? key : (DICTS[lang]?.[key] ?? key);
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}

// Plural forms: English one/other; Ukrainian and Russian one/few/many.
const FORMS = {
  titles: { en: ['title', 'titles'], uk: ['тайтл', 'тайтли', 'тайтлів'], ru: ['тайтл', 'тайтла', 'тайтлов'] },
  episodes: { en: ['episode', 'episodes'], uk: ['серія', 'серії', 'серій'], ru: ['серия', 'серии', 'серий'] },
  newEps: { en: ['new', 'new'], uk: ['нова', 'нові', 'нових'], ru: ['новая', 'новые', 'новых'] }
};

export function plural(n, word) {
  const f = FORMS[word]?.[lang] || FORMS[word]?.en;
  if (!f) return word;
  if (lang === 'en') return n === 1 ? f[0] : f[1];
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return f[0];
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return f[1];
  return f[2];
}

export function locale() {
  return { en: 'en-GB', uk: 'uk-UA', ru: 'ru-RU' }[lang] || 'en-GB';
}

// Translates static HTML once on page load: text nodes and placeholder / title / aria-label.
const CYR = /[Ѐ-ӿ]/;
export function translateDom(root = document.body) {
  document.documentElement.lang = lang;
  if (lang === 'uk') return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (CYR.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const m = n.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
    n.nodeValue = m[1] + t(m[2]) + m[3];
  }
  for (const el of root.querySelectorAll('[placeholder],[title],[aria-label]')) {
    for (const a of ['placeholder', 'title', 'aria-label']) {
      const v = el.getAttribute(a);
      if (v && CYR.test(v)) el.setAttribute(a, t(v));
    }
  }
}
