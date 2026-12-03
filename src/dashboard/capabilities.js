export function pickRoute(route, capabilities) {
  const views = capabilities?.views ?? [];
  return views.includes(route) ? route : 'today';
}
