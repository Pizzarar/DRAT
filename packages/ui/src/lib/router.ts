export type RouteId = 'home' | 'spending' | 'debts' | 'goals' | 'import' | 'dev/num';

const VALID_ROUTES = new Set<RouteId>(['home', 'spending', 'debts', 'goals', 'import', 'dev/num']);

export function parseHash(hash: string): RouteId {
  const cleaned = hash.replace(/^#\/?/, '').replace(/\/+$/, '').trim().toLowerCase();
  if (VALID_ROUTES.has(cleaned as RouteId)) {
    return cleaned as RouteId;
  }
  return 'home';
}

export function toHash(route: RouteId): string {
  return `#/${route}`;
}

export function navigate(route: RouteId): void {
  const nextHash = toHash(route);
  if (typeof window !== 'undefined') {
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
}
