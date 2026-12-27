// Source texts are English. The server puts the chosen language into <html lang>; Chinese comes from zh.json.
// {0} is the first argument, {0|day|days} picks the singular when that argument is 1.
import ZH from './zh.json';

export const lang = document.documentElement.lang.startsWith('zh') ? 'zh' : 'en';
export function tr(text, ...args) {
  const s = (lang === 'zh' && ZH[text]) || text;
  return s.replace(/\{(\d)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, i, one, many) => (one == null ? args[i] : +args[i] === 1 ? one : many));
}
