// Pure state helpers shared by the UI and regression tests.
export const ZOOM_LEVELS = [0.6, 0.8, 1.0, 1.25, 1.5];
export const ZOOM_LABELS = ['极小', '小', '正常', '大', '特大'];

export function normalizeZoomIndex(value) {
  if (value === null || value === undefined || value === '') return 2;
  const index = Number(value);
  return Number.isFinite(index) ? Math.max(0, Math.min(ZOOM_LEVELS.length - 1, Math.round(index))) : 2;
}

// Dialogs always resolve their target against the latest main-process snapshot.
export function reconcileBookReferences(books, ...references) {
  const byId = new Map(books.map((book) => [book.id, book]));
  return references.map((reference) => reference ? byId.get(reference.id) || null : null);
}
