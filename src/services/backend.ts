const NOTE = 'backend';
const LOAD_AGAIN_WITHIN_MS = 5_000; // later, somebody may be voting
const LIST_SETTLES_MS = 60_000; // after a move, some of Google's servers can have the old list for this long

type Page = Pick<typeof window, 'fetch' | 'history' | 'localStorage' | 'location'>;

// The address that the list gave to a page with `builtIn` in its config.json, and when
type Note = { url: string; builtIn: string; since: number };

function readNote(page: Page, builtIn: string): Note | null {
  try {
    const note = JSON.parse(page.localStorage.getItem(NOTE) ?? 'null') as Note | null;
    // One from before a deploy with another address is worth nothing
    return note?.builtIn === builtIn && typeof note.url === 'string' ? note : null;
  } catch {
    return null;
  }
}

// Returns whether the browser kept it
function writeNote(page: Page, note: Note): boolean {
  try {
    page.localStorage.setItem(NOTE, JSON.stringify(note));
    return true;
  } catch {
    return false;
  }
}

// The address in the list, or null when there is no good answer
async function askList(page: Page, listUrl: string): Promise<string | null> {
  try {
    const response = await page.fetch(listUrl);
    const url = response.ok ? (await response.json() as { ezpoll?: unknown }).ezpoll : null;
    return typeof url === 'string' && url.startsWith('https://') ? url : null;
  } catch {
    return null;
  }
}

// Where the server is. Its owner can move it, and a public list says where it is now. The page does not wait for that list,
// which can take seconds to answer: it starts with the address that the list gave last time, or else with `builtIn`. When
// the server has moved, the page loads once more, with the new address.
export function findBackend(listUrl: string, builtIn: string, page: Page = window): string {
  const openedAt = page.location.href;
  const start = Date.now();
  const note = readNote(page, builtIn);
  const url = note?.url ?? builtIn;

  void askList(page, listUrl).then(listed => {
    const now = Date.now();
    if (listed === null || listed === url) return;
    // Either way around, because the clock can have been wrong
    if (note && Math.abs(now - note.since) < LIST_SETTLES_MS) return;
    // Without the note, the next page would start with the old address and load again, and so on
    if (!writeNote(page, { url: listed, builtIn, since: now }) || now - start >= LOAD_AGAIN_WITHIN_MS) return;
    // An invite link is gone from the address by now if the old server did not know its poll
    page.history.replaceState(null, '', openedAt);
    page.location.reload();
  });
  return url;
}
