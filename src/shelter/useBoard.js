// src/shelter/useBoard.js  (Role 4)
// Loads the board for a drive and refreshes it every 2 seconds while the tab is visible.
// Shared by the shelter screen and the organizer view.

import { useCallback, useEffect, useState } from 'react';
import { getJson } from '../../shared/api.js';

const enc = encodeURIComponent;

export function useBoard(driveId) {
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(
    async (signal) => {
      try {
        setBoard(await getJson(`/api/drives/${enc(driveId)}/board`, { signal }));
        setError(null);
      } catch (e) {
        if (e.name !== 'AbortError') setError(e.message);
      }
    },
    [driveId],
  );

  useEffect(() => {
    if (!driveId) return undefined; // the app may still be starting the drive
    const controller = new AbortController();
    refresh(controller.signal);
    const timer = setInterval(() => {
      if (!document.hidden) refresh(controller.signal); // pause while the tab is hidden
    }, 2000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [driveId, refresh]);

  return { board, error, refresh: () => refresh() };
}