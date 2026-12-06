export type RouteId = 'home' | 'spending' | 'debts' | 'goals' | 'import' | 'dev/num';

const CORE_ROUTES = new Set<RouteId>(['home', 'spending', 'debts', 'goals', 'import']);

export function isKnownRoute(candidate: string, allowDev: boolean = import.meta.env.DEV): candidate is RouteId {
  if (CORE_ROUTES.has(candidate as RouteId)) return true;
  if (allowDev && candidate === 'dev/num') return true;
  return false;
}

export function parseHash(hash: string, allowDev: boolean = import.meta.env.DEV): RouteId {
  const cleaned = hash.replace(/^#\/?/, '').replace(/\/+$/, '').trim().toLowerCase();
  if (isKnownRoute(cleaned, allowDev)) {
    return cleaned;
  }
  return 'home';
}

export function syncHashOrRewrite(allowDev: boolean = import.meta.env.DEV): RouteId {
  if (typeof window === 'undefined') return 'home';
  const rawHash = window.location.hash;
  const route = parseHash(rawHash, allowDev);
  const canonical = toHash(route);
  if (rawHash !== '' && rawHash !== canonical) {
    const url = `${window.location.pathname}${window.location.search}${canonical}`;
    window.history.replaceState(null, '', url);
  }
  return route;
}

export function toHash(route: RouteId): string {
  return `#/${route}`;
}

export function navigate(route: RouteId): void {
  const nextHash = toHash(route);
  if (typeof window !== 'undefined' && window.location.hash !== nextHash) {
    window.location.hash = nextHash;
  }
}
