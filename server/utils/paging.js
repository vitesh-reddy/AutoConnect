const MAX_PAGE = 1_000_000; // Keeps skip() within what MongoDB accepts.
const MAX_LIMIT = 100;

function readCount(value, fallback, max) {
  return Math.min(max, Math.max(1, Number.parseInt(String(value || fallback), 10) || fallback));
}

export const readPage = (query) => readCount(query.page, 1, MAX_PAGE);
export const readLimit = (query, fallback = 25) => readCount(query.limit, fallback, MAX_LIMIT);
export const countPages = (total, limit) => Math.max(1, Math.ceil(total / limit));
