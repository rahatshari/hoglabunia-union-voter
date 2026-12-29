import { safeLocalGet, safeLocalSet } from './safeStorage';

export const FAVORITE_VILLAGES_STORAGE_KEY = 'voter_favorite_villages_v1';
export const FAVORITE_VILLAGES_EVENT = 'favorite_villages_changed';

let memoryFavorites: string[] = [];

function normalizeList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function loadFavoriteVillages(): string[] {
  try {
    const raw = safeLocalGet(FAVORITE_VILLAGES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const list = normalizeList(parsed);
      memoryFavorites = list;
      return list;
    }
  } catch {
    // fallback to memory
  }
  return [...memoryFavorites];
}

export function saveFavoriteVillages(list: string[], silent = false): string[] {
  const clean = normalizeList(list);
  memoryFavorites = clean;
  safeLocalSet(FAVORITE_VILLAGES_STORAGE_KEY, JSON.stringify(clean));
  if (!silent && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FAVORITE_VILLAGES_EVENT, { detail: clean }));
  }
  return clean;
}

export function isVillageFavorite(villageName: string, favorites?: string[]): boolean {
  const clean = String(villageName || '').trim();
  if (!clean) return false;
  const list = favorites ?? loadFavoriteVillages();
  return list.includes(clean);
}

export function toggleFavoriteVillage(villageName: string): {
  favorites: string[];
  isFavorite: boolean;
} {
  const clean = String(villageName || '').trim();
  const current = loadFavoriteVillages();
  if (!clean) {
    return { favorites: current, isFavorite: false };
  }

  if (current.includes(clean)) {
    const next = saveFavoriteVillages(current.filter((v) => v !== clean));
    return { favorites: next, isFavorite: false };
  }

  const next = saveFavoriteVillages([...current, clean]);
  return { favorites: next, isFavorite: true };
}

/**
 * Sorts any array of village names or village objects so pinned/favorite villages
 * always stay at the very front (in the order they were pinned, or preserving secondary sort),
 * followed by non-favorite villages in their original order.
 */
export function sortWithFavoriteVillagesFirst<T>(
  items: T[],
  getVillageName: (item: T) => string,
  favorites?: string[],
  preservePinnedOrder = true
): T[] {
  if (!Array.isArray(items) || items.length <= 1) return [...(items || [])];
  const favList = favorites ?? loadFavoriteVillages();
  if (favList.length === 0) return [...items];

  const favOrderMap = new Map<string, number>();
  favList.forEach((name, idx) => {
    favOrderMap.set(name.trim(), idx);
  });

  const pinned: Array<{ item: T; pinIdx: number; origIdx: number }> = [];
  const others: T[] = [];

  items.forEach((item, origIdx) => {
    const name = String(getVillageName(item) || '').trim();
    const pinIdx = favOrderMap.get(name);
    if (pinIdx !== undefined) {
      pinned.push({ item, pinIdx, origIdx });
    } else {
      others.push(item);
    }
  });

  if (preservePinnedOrder) {
    pinned.sort((a, b) => a.pinIdx - b.pinIdx);
  } else {
    pinned.sort((a, b) => a.origIdx - b.origIdx);
  }

  return [...pinned.map((p) => p.item), ...others];
}
