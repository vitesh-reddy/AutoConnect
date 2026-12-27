import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { nextSearchQuery } from '../lib/listParams.js';

const TYPING_PAUSE_MS = 280;
const NO_ROWS = [];

/** A list's filters and page, kept in the address: Back, a reload and a link bring them back. */
export function useListParams(parse, merge) {
  const [searchParams, setSearchParams] = useSearchParams();
  const updateParams = useCallback(
    (patch, { replace = false } = {}) => {
      const next = merge(searchParams, patch);
      if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams, merge]
  );
  return [parse(searchParams), updateParams];
}

/** The text in a list's search box. What is typed reaches the address, `query`, after a short pause. */
export function useSearchBox(query, updateParams) {
  const [input, setInput] = useState(query);
  const ownQueryRef = useRef(query);

  // Back and Forward move the query into the box. Our own delayed write must not: the box is already ahead of it.
  useEffect(() => {
    if (ownQueryRef.current === query) return;
    ownQueryRef.current = query;
    setInput(query);
  }, [query]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = nextSearchQuery(input, query);
      if (next === null) return;
      ownQueryRef.current = next;
      updateParams({ q: next, page: 1 }, { replace: true });
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [input, query, updateParams]);

  return [input, setInput];
}

/**
 * One page of people from the server. `listKey` names the page that is asked for, `fetchPage` gets it, and `data` is
 * the last answer, which may still be that of another page: `isCurrent` says whether it is the one asked for.
 */
export function useListData({ listKey, page, emptyData, fetchPage, onAnswer, updateParams }) {
  const { isJobActive, dbConnected } = useWorkbench();
  const [data, setData] = useState({ listKey: '', ...emptyData });
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const requestRef = useRef(0);

  useEffect(
    () => () => {
      requestRef.current += 1; // A late answer must not move the address after the user has left this page.
    },
    []
  );

  const load = async () => {
    const request = ++requestRef.current;
    setIsLoading(true);
    setLoadError('');
    try {
      const answer = await fetchPage();
      if (request !== requestRef.current) return;
      if (answer.page > answer.totalPages && page > 1) {
        updateParams({ page: Math.max(1, answer.totalPages) }, { replace: true });
        return;
      }
      onAnswer?.(answer, data.items);
      setData({ ...answer, listKey });
    } catch (err) {
      if (request === requestRef.current) setLoadError(err.message);
    } finally {
      if (request === requestRef.current) setIsLoading(false);
    }
  };
  // Timers, awaits and effects must refresh the list on screen now, not the one they started from.
  const loadRef = useRef(load);
  loadRef.current = load;
  const refreshList = useCallback(() => loadRef.current(), []);

  useEffect(() => {
    refreshList();
  }, [listKey, refreshList]);

  // A finished run changed these rows, and a returning database can answer a load that failed.
  const wasRef = useRef({ isJobActive, dbConnected });
  useEffect(() => {
    const was = wasRef.current;
    wasRef.current = { isJobActive, dbConnected };
    if ((was.isJobActive && !isJobActive) || (!was.dbConnected && dbConnected && loadError)) refreshList();
  }, [isJobActive, dbConnected, loadError, refreshList]);

  const isCurrent = data.listKey === listKey;
  const rows = useMemo(() => (isCurrent ? data.items : NO_ROWS), [isCurrent, data.items]);

  // Next is below a long list. The new page starts where a list starts.
  const listRef = useRef(null);
  const isNewPageRef = useRef(false);
  useEffect(() => {
    if (!isCurrent || !isNewPageRef.current) return;
    isNewPageRef.current = false;
    if (listRef.current?.getBoundingClientRect().top < 0) listRef.current.scrollIntoView({ block: 'start' });
  }, [isCurrent]);

  return {
    data,
    setData,
    isCurrent,
    isLoading,
    loadError,
    rows, // Never those of another page, so nobody else can be selected or acted on.
    // While another page loads, the last one stays in place, faded and out of reach, so that nothing jumps.
    drawnRows: isCurrent ? rows : loadError ? NO_ROWS : data.items,
    refreshList,
    listRef,
    goToPage: (nextPage) => {
      isNewPageRef.current = true;
      updateParams({ page: nextPage });
    },
  };
}
