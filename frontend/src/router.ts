import { useSyncExternalStore } from 'react';

/** Hash routing: #/ , #/b/<board id> , #/join/<share token> , #/reset/<token> , #/verify/<token> */
export const useHash = () => useSyncExternalStore((cb) => { addEventListener('hashchange', cb); return () => removeEventListener('hashchange', cb); }, () => location.hash || '#/');
export const go = (h: string) => { location.hash = h; };
