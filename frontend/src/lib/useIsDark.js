import { useEffect, useState } from 'react';

/** True while the dark theme is on (follows the `theme-dark` class on <html>). */
export function useIsDark() {
  const read = () => typeof document !== 'undefined' && document.documentElement.classList.contains('theme-dark');
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

/** TinyMCE look for the current theme: dark UI skin and dark editing area. */
export function tinyTheme(dark) {
  return dark
    ? {
        skin: 'oxide-dark',
        content_css: 'dark',
        body: 'color:#e8ecf4;background-color:#161a22;',
        link: '#aab4e0',
        heading: '#f1f4f9',
        muted: '#8b95a7',
        code: '#1f2430',
        line: '#2a3140',
      }
    : {
        skin: 'oxide',
        content_css: 'default',
        body: 'color:#18181b;background-color:#ffffff;',
        link: '#5f6ca3',
        heading: '#09090b',
        muted: '#71717a',
        code: '#f4f4f5',
        line: '#e4e4e7',
      };
}
