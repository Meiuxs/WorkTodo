const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function createShortcutHandler({ navigate, focusQuickAdd, focusSearch, isBlocked = () => false, enabledViews = null }) {
  const allowed = (route) => enabledViews === null || enabledViews.includes(route);
  const actions = {
    n: focusQuickAdd,
    f: focusSearch,
    t: () => { if (allowed('today')) navigate('today'); },
    w: () => { if (allowed('week')) navigate('week'); },
    m: () => { if (allowed('month')) navigate('month'); },
    r: () => { if (allowed('history')) navigate('history'); },
  };
  return (event) => {
    if (event.defaultPrevented || isBlocked() || EDITABLE_TAGS.has(event.target?.tagName)) return;
    const action = actions[event.key?.toLowerCase()];
    if (action === undefined) return;
    event.preventDefault();
    action();
  };
}
