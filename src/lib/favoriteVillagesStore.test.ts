import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isVillageFavorite,
  loadFavoriteVillages,
  saveFavoriteVillages,
  sortWithFavoriteVillagesFirst,
  toggleFavoriteVillage,
} from './favoriteVillagesStore';

test('toggleFavoriteVillage pins, unpins, and deduplicates village names cleanly', () => {
  saveFavoriteVillages([], true);
  assert.deepEqual(loadFavoriteVillages(), []);

  const r1 = toggleFavoriteVillage('হোগলাবুনিয়া');
  assert.equal(r1.isFavorite, true);
  assert.deepEqual(r1.favorites, ['হোগলাবুনিয়া']);
  assert.equal(isVillageFavorite('হোগলাবুনিয়া'), true);

  const r2 = toggleFavoriteVillage('পাঠামারা');
  assert.equal(r2.isFavorite, true);
  assert.deepEqual(r2.favorites, ['হোগলাবুনিয়া', 'পাঠামারা']);

  // Unpin first village
  const r3 = toggleFavoriteVillage('হোগলাবুনিয়া');
  assert.equal(r3.isFavorite, false);
  assert.deepEqual(r3.favorites, ['পাঠামারা']);

  saveFavoriteVillages([], true);
});

test('sortWithFavoriteVillagesFirst always keeps pinned/favorite villages at the front', () => {
  const villages = ['গুয়াবাড়িয়া', 'কালিকা বাড়ি', 'গোদাড়া', 'হোগলাবুনিয়া', 'পাঠামারা'];
  const favs = ['পাঠামারা', 'গোদাড়া'];

  const sortedPinnedOrder = sortWithFavoriteVillagesFirst(villages, (v) => v, favs, true);
  assert.deepEqual(sortedPinnedOrder, [
    'পাঠামারা',
    'গোদাড়া',
    'গুয়াবাড়িয়া',
    'কালিকা বাড়ি',
    'হোগলাবুনিয়া',
  ]);

  // When preservePinnedOrder is false (e.g. secondary sort by voter count), favorites still stay on top
  const sortedSecondary = sortWithFavoriteVillagesFirst(villages, (v) => v, favs, false);
  assert.deepEqual(sortedSecondary, [
    'গোদাড়া',
    'পাঠামারা',
    'গুয়াবাড়িয়া',
    'কালিকা বাড়ি',
    'হোগলাবুনিয়া',
  ]);
});
