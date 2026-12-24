// Runs inside the Kodik and Alloha frames (3.2.0), and only when Tsuzuki's watch page embeds them.
// The player's full screen covers the watch page, so the page's "next episode" badge can't be seen
// there: this draws the same badge inside the frame, above the full-screen player (a popover is in
// the top layer too). Outside full screen the page's own badge is used and this one stays hidden.
(() => {
  const PAGE = `chrome-extension://${chrome.runtime.id}`;
  if (window.top === window || window.parent !== window.top || location.ancestorOrigins?.[0] !== PAGE) return;

  let offer = null, host = null;      // offer: { text, yes, no } in the viewer's language

  function hide() { host?.remove(); host = null; }
  function answer(next) { offer = null; hide(); window.parent.postMessage({ tsuzuki: next ? 'next' : 'later' }, PAGE); }

  function show() {
    hide();
    if (!offer || !document.fullscreenElement) return;
    host = document.createElement('div');
    host.popover = 'manual';
    host.style.cssText = 'all:initial;position:fixed;inset:auto 24px 130px auto;margin:0;border:0;padding:0;background:none;overflow:visible;z-index:2147483647';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      div { display: flex; align-items: center; gap: 10px; padding: 10px 12px 10px 16px; border-radius: 12px; background: rgba(20,20,24,.92);
        color: #fff; font: 600 15px/1.3 system-ui, sans-serif; box-shadow: 0 6px 20px rgba(0,0,0,.35); }
      button { height: 36px; padding: 0 14px; border: 0; border-radius: 9px; font: inherit; color: #fff; background: rgba(255,255,255,.16); cursor: pointer; }
      button.yes { background: #d9363e; }
      button:hover { filter: brightness(1.12); }
      button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }`;
    const box = document.createElement('div');
    const text = document.createElement('span');
    text.textContent = offer.text;
    const btn = (label, cls, next) => {
      const b = document.createElement('button');
      b.className = cls; b.textContent = label;
      b.addEventListener('click', e => { e.stopPropagation(); if (e.isTrusted) answer(next); });
      return b;
    };
    box.append(text, btn(offer.yes, 'yes', true), btn(offer.no, '', false));
    root.append(style, box);
    document.documentElement.append(host);
    host.showPopover();
  }

  addEventListener('message', e => {
    if (e.source !== window.parent || e.origin !== PAGE || !e.data || typeof e.data !== 'object' || !('tsuzukiOffer' in e.data)) return;
    const o = e.data.tsuzukiOffer;
    offer = o ? { text: String(o.text), yes: String(o.yes), no: String(o.no) } : null;
    show();
  });
  document.addEventListener('fullscreenchange', show);
})();
