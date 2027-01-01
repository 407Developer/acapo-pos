export const themeScript = `(function(){var phone=matchMedia('(prefers-color-scheme: dark)');function apply(){var t;try{t=localStorage.getItem('theme')}catch(e){}if(t!=='dark'&&t!=='light')t=phone.matches?'dark':'light';document.documentElement.dataset.theme=t}apply();phone.addEventListener('change',apply)})()`;

export const isDark = () => document.documentElement.dataset.theme === 'dark';

export function onThemeChange(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributeFilter: ['data-theme'],
  });
  return () => observer.disconnect();
}

export function saveTheme(theme: 'dark' | 'light') {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('theme', theme);
  } catch {}
}
