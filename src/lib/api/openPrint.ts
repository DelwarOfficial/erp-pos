// Open a /print/... page in a new tab. Print pages are plain server routes, so an
// expired access cookie is not refreshed there (401). A call through apiFetch
// first refreshes the session, then the print page opens signed in.
import { apiFetch } from './client';

export async function openPrint(url: string): Promise<void> {
  const win = window.open('about:blank', '_blank'); // opened now, inside the click, so pop-up blockers allow it
  try { await apiFetch('/api/v1/me'); } catch { /* the print page reports its own error */ }
  if (win) win.location.href = url; else window.location.href = url;
}
