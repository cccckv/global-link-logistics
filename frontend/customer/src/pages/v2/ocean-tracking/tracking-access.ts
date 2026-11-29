type TrackingAccess = { readonly mode: 'read' } | {
  readonly mode: 'write'; readonly storageKey: string | null;
};

export function trackingAccess(): TrackingAccess | null {
  const raw = localStorage.getItem('user');
  if (!raw) return null;
  try {
    const user: unknown = JSON.parse(raw);
    if (typeof user !== 'object' || user === null || !('userRole' in user)) return null;
    if (user.userRole === 'ADMIN' || user.userRole === 'SALES') {
      const id = 'id' in user && typeof user.id === 'string' ? user.id.trim() : '';
      return { mode: 'write', storageKey: id ? `ocean-tracking:import:v1:${id}` : null };
    }
    return user.userRole === 'FINANCE' ? { mode: 'read' } : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
