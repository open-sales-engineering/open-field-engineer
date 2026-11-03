(() => {
  const root = globalThis.document.documentElement;
  let preference = 'system';
  try {
    const saved = globalThis.localStorage.getItem('ofe.appearance');
    if (saved === 'light' || saved === 'dark' || saved === 'system') preference = saved;
    else if (saved !== null) console.warn('[OFE_APPEARANCE] Ignored an invalid saved appearance preference.');
  } catch {
    console.error('[OFE_APPEARANCE] Appearance storage could not be read.');
    root.dataset.appearanceError = 'Appearance storage is unavailable. Changes apply to this window only.';
  }
  const dark = preference === 'dark' || (preference === 'system' && globalThis.matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.appearance = preference;
  root.dataset.theme = dark ? 'dark' : 'light';
  globalThis.document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101b25' : '#f3f6f8');
})();
