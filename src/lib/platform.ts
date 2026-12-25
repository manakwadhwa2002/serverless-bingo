import { Platform, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';

export const isWeb = Platform.OS === 'web';

export async function copyText(text: string): Promise<void> {
  await Clipboard.setStringAsync(text);
}

export async function pasteText(): Promise<string> {
  try {
    return await Clipboard.getStringAsync();
  } catch {
    return '';
  }
}

/** Native share sheet; on web uses the Web Share API when present, otherwise copies the link. */
export async function shareInvite(message: string, url: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (isWeb) {
    const nav: any = typeof navigator !== 'undefined' ? navigator : null;
    if (nav?.share) {
      try {
        await nav.share({ title: 'Join my Bingo game', text: message, url });
        return 'shared';
      } catch (e: any) {
        if (e?.name === 'AbortError') return 'cancelled';
      }
    }
    await copyText(url);
    return 'copied';
  }
  const res = await Share.share({ message: `${message}\n${url}` });
  return res.action === Share.dismissedAction ? 'cancelled' : 'shared';
}

export function buzz(kind: 'light' | 'success' | 'error', enabled: boolean) {
  if (!enabled || isWeb) return;
  try {
    if (kind === 'light') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    else Haptics.notificationAsync(kind === 'success' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error);
  } catch {}
}

/** Web: read/clear the invite in the URL fragment. */
export function webHash(): string {
  return isWeb && typeof window !== 'undefined' ? window.location.hash : '';
}

export function setWebHash(hash: string) {
  if (!isWeb || typeof window === 'undefined') return;
  const url = window.location.pathname + window.location.search + (hash ? hash : '');
  window.history.replaceState(null, '', url);
}

/** Web only: reload the page (e.g. to pick up a newer deployed version). */
export function reloadPage() {
  if (isWeb && typeof window !== 'undefined') window.location.reload();
}
