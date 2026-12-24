import { AD_CONFIG, AdPlacement } from './config';
import { setWebHash, webHash } from '../lib/platform';

/**
 * Web: Google H5 Games Ads (AdSense "adBreak"). Active only when an AdSense publisher id is set
 * in config.ts. Always resolves, so an ad can never block the game.
 */
declare global {
  interface Window {
    adsbygoogle?: unknown[];
    adBreak?: (o: Record<string, unknown>) => void;
    adConfig?: (o: Record<string, unknown>) => void;
  }
}

let ready: Promise<boolean> | null = null;

/** Web loads the ad script lazily, at the first ad break (see showRealInterstitial). */
export function initAds(): Promise<boolean> {
  return Promise.resolve(!!AD_CONFIG.web.adsenseClient);
}

function loadScript(): Promise<boolean> {
  if (ready) return ready;
  ready = new Promise<boolean>((resolve) => {
    const client = AD_CONFIG.web.adsenseClient;
    if (!client || typeof document === 'undefined') return resolve(false);
    window.adsbygoogle = window.adsbygoogle || [];
    window.adBreak = window.adConfig = function (o: Record<string, unknown>) {
      window.adsbygoogle!.push(o);
    };
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
    s.crossOrigin = 'anonymous';
    s.setAttribute('data-ad-client', client);
    s.setAttribute('data-ad-frequency-hint', '60s');
    if (AD_CONFIG.web.testMode) s.setAttribute('data-adbreak-test', 'on');
    s.onload = () => {
      window.adConfig!({ preloadAdBreaks: 'on', sound: 'off' });
      resolve(true);
    };
    s.onerror = () => resolve(false); // blocked by an ad blocker, offline, etc.
    document.head.appendChild(s);
  });
  return ready;
}

export async function showRealInterstitial(placement: AdPlacement): Promise<void> {
  // The invite (room key) lives in the URL fragment. Hide it while the third-party ad script loads
  // and runs, so it never ends up in an ad request; restore it afterwards (refresh/rejoin keeps working).
  const hash = webHash();
  if (hash) setWebHash('');
  try {
    if (!(await loadScript()) || !window.adBreak) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 60_000);
      window.adBreak!({
        type: placement === 'game_start' ? 'start' : 'next',
        name: placement,
        adBreakDone: () => {
          clearTimeout(t);
          resolve();
        },
      });
    });
  } finally {
    if (hash && !webHash()) setWebHash(hash);
  }
}
