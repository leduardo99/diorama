/**
 * The sentence for a note of a palette proposal (`paletteNoteSchema`), said in the reader's language from the note's kind and data:
 * the colors, the ramp's name and the distance in OKLab. The importer's own English `detail` is only for a note whose data does
 * not carry what its sentence needs (an older server), so nothing is ever left unsaid. The rule ids (CL-02, CL-04) stay in the text.
 */

import type { PaletteNote } from '@diorama/schema';
import type { Translator } from '../i18n/core';

export function noteSentence(note: PaletteNote, { t, plural, number }: Pick<Translator, 't' | 'plural' | 'number'>): string {
  const [first, second] = note.colors;
  switch (note.kind) {
    case 'equal-lightness':
      if (first && second && note.ramp) return t('palette.notes.sentences.equalLightness', { from: first, to: second, ramp: note.ramp });
      break;
    case 'near-duplicate':
      if (first && second && note.distance !== undefined) {
        return t('palette.notes.sentences.nearDuplicate', { a: first, b: second, distance: number(note.distance, { minimumFractionDigits: 4, maximumFractionDigits: 4 }) });
      }
      // A color listed twice in the file carries only that color.
      if (first && !second) return t('palette.notes.sentences.repeated', { color: first });
      break;
    case 'ramp-length':
      if (note.ramp) {
        const colors = plural('counts.colors', note.colors.length);
        return t(note.colors.length < 2 ? 'palette.notes.sentences.rampShort' : 'palette.notes.sentences.rampLong', { ramp: note.ramp, colors });
      }
      break;
  }
  return note.detail;
}
