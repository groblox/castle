// Which castle and room are on show, as the address has them
// (?castle=aberwen&room=kitchen). Switching castle reloads the page, so every
// module can read that once at load; the room changes in place.
// This file imports nothing, so anything may import it.

// The first is shown when the address names none.
export const SITES = [
  { id: 'aguzaderas', name: 'Castillo de las Aguzaderas', when: 'c. 1410', where: 'El Coronil, Seville' },
  { id: 'aberwen', name: 'Aberwen Castle', when: 'c. 1290', where: 'A fictional Edwardian castle in North Wales' },
];
const DEFAULT = SITES[0].id;

const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('castle');
export const SITE_ID = SITES.some((s) => s.id === asked) ? asked : DEFAULT;

/** An address with one setting changed (null removes it) and every other left as it was written. */
function withParam(href, key, value) {
  const u = new URL(href);
  const rest = u.search.slice(1).split('&').filter((p) => p && !new URLSearchParams(p).has(key));
  if (value !== null) rest.push(`${key}=${encodeURIComponent(value)}`);
  u.search = rest.join('&');
  return u.toString();
}

/** The address of the same page showing another castle: other settings are kept, but not the room. */
export function siteUrl(id) {
  return withParam(withParam(location.href, 'castle', id === DEFAULT ? null : id), 'room', null);
}

/** The room the address asks for, if any. */
export const askedRoom = () => new URLSearchParams(location.search).get('room');

/** The address of this page opened on a room (null for the whole castle). */
export const roomUrl = (id) => withParam(location.href, 'room', id);

/** Keep the address in step with the room on show, without adding to the history. */
export function showRoomInAddress(id) {
  const url = roomUrl(id);
  if (url === location.href) return;
  try {
    history.replaceState(history.state, '', url);
  } catch {
    // some browsers refuse very frequent changes (a held [ or ] key): the address catches up at the next one
  }
}
