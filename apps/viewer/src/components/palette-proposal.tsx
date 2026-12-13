import type { PaletteImport, PaletteNote } from '@diorama/schema';
import { ColorSwatch } from '@/components/ui/color-swatch';
import { useT } from '@/i18n';
import { noteSentence } from '@/lib/palette-notes';

/** The note kinds the importer reports (`paletteNoteSchema`), each with its dictionary key. */
const NOTE_KEYS: Record<PaletteNote['kind'], 'palette.notes.equalLightness' | 'palette.notes.nearDuplicate' | 'palette.notes.rampLength'> = {
  'equal-lightness': 'palette.notes.equalLightness',
  'near-duplicate': 'palette.notes.nearDuplicate',
  'ramp-length': 'palette.notes.rampLength',
};

function Swatches({ colors }: { colors: readonly string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {colors.map((hex, index) => (
        <ColorSwatch key={`${hex}-${index}`} size="sm" color={hex} aria-label={hex} title={hex} />
      ))}
    </span>
  );
}

/**
 * What the importer proposes for a palette file, to read before the project is made: its ramps as swatches, dark to light and in
 * the order the importer gave them, and each note it made on what does not close. Each note's sentence is built here from its kind and data
 * (`lib/palette-notes.ts`), so it is in the interface language like the kind and the title around it.
 */
export function PaletteProposal({ proposal }: { proposal: PaletteImport }) {
  const { t, plural, number } = useT();
  return (
    <div className="flex max-h-80 flex-col gap-3 overflow-auto rounded-md border p-3">
      <p className="text-sm font-medium">
        {t('palette.proposal.title')}
        <span className="ml-2 font-normal text-muted-foreground">
          {t('palette.proposal.summary', { colors: plural('counts.colors', proposal.colors.length), ramps: plural('counts.ramps', proposal.ramps.length) })}
        </span>
      </p>
      <ul className="flex flex-col gap-2" aria-label={t('palette.proposal.title')}>
        {proposal.ramps.map((ramp) => (
          <li key={ramp.name} className="flex flex-col gap-1">
            <span className="font-mono text-xs text-muted-foreground">{ramp.name}</span>
            <Swatches colors={ramp.tokens} />
          </li>
        ))}
      </ul>
      {proposal.notes.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('palette.notes.none')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{t('palette.notes.title', { count: proposal.notes.length })}</p>
          <ul className="flex flex-col gap-2">
            {proposal.notes.map((note, index) => (
              <li key={`${note.kind}-${index}`} className="flex flex-col gap-1 text-xs">
                <span className="font-medium">{t(NOTE_KEYS[note.kind])}</span>
                <Swatches colors={note.colors} />
                <span className="text-muted-foreground">{noteSentence(note, { t, plural, number })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
