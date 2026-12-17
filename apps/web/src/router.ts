// Tiny client-side router on the History API (no dependency). Routes:
//   /                      home: what this is, links to the three screens
//   /kiosk/:kioskId        kiosk screen (tablet, landscape): QR, booth state, live session, console overlay
//   /k/:kioskId            customer onboarding (the QR target): node, channel, demo wallet, Start
//   /s/:sessionId          customer live session: Wh, CKB, intervals, relay, payment feed, Stop
//   /r/:sessionId          receipt with in-browser verification
//   /console               operator console (live event stream)
import { useEffect, useState } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'kiosk'; kioskId: string }
  | { name: 'onboard'; kioskId: string }
  | { name: 'session'; sessionId: string }
  | { name: 'receipt'; sessionId: string }
  | { name: 'console' }
  | { name: 'not_found'; path: string };

const KIOSK_ID = /^[a-z0-9-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRoute(pathname: string): Route {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  const [head, arg, ...rest] = parts;
  if (parts.length === 0) return { name: 'home' };
  if (rest.length === 0 && arg !== undefined) {
    if (head === 'kiosk' && KIOSK_ID.test(arg)) return { name: 'kiosk', kioskId: arg };
    if (head === 'k' && KIOSK_ID.test(arg)) return { name: 'onboard', kioskId: arg };
    if (head === 's' && UUID.test(arg)) return { name: 'session', sessionId: arg.toLowerCase() };
    if (head === 'r' && UUID.test(arg)) return { name: 'receipt', sessionId: arg.toLowerCase() };
  }
  if (parts.length === 1 && head === 'console') return { name: 'console' };
  return { name: 'not_found', path: pathname };
}

export function navigate(path: string, replace = false): void {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.pathname));
  useEffect(() => {
    const onPop = () => setRoute(parseRoute(location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return route;
}

/** Same-origin link click → client navigation (keeps modifier-clicks and new tabs working). */
export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>): void {
  const a = e.currentTarget;
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (a.target && a.target !== '_self') return;
  const url = new URL(a.href);
  if (url.origin !== location.origin) return;
  e.preventDefault();
  navigate(url.pathname + url.hash);
}
