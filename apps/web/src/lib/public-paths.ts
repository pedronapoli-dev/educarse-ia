/** Routes reachable without a session (the proxy lets them through). */
export const PUBLIC_PATHS = ['/', '/login', '/termos', '/privacidade', '/planos']

/** Routes that render their own chrome, so the global navbar stays out. */
export const NAVBAR_HIDDEN_PATHS = ['/', '/login']
