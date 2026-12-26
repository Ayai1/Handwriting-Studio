import { StudioError } from './error.js';
export const categories = [
  { id: 'lowercase', label: 'Lowercase letters', values: 'abcdefghijklmnopqrstuvwxyz' },
  { id: 'uppercase', label: 'Uppercase letters', values: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' },
  { id: 'numbers', label: 'Numbers', values: '0123456789' },
  { id: 'symbols', label: 'Punctuation and symbols', values: '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~' }
];
export const words = 'the and of to in is that it for as with was be by on are this from or an'.split(' ');
export function category(value) {
  if (words.includes(value)) return 'words';
  const cat = categories.find(c => value?.length === 1 && c.values.includes(value));
  if (!cat) throw StudioError.invalid('Choose a character or word from the studio catalog');
  return cat.id;
}
