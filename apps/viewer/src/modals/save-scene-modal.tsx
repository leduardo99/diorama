import { useState } from 'react';
import NiceModal from '@ebay/nice-modal-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { SceneData } from '@diorama/volume';
import { CheckIcon, PlayIcon, SaveIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Rich, useT } from '@/i18n';
import { api } from '@/lib/api';
import { exportFailureText } from '@/lib/export-errors';
import { isValidCharacterName } from '@/lib/outfit/save';
import { useModalDialog } from '@/lib/use-modal-dialog';

interface Props {
  project: string;
  scene: SceneData;
  /** The name of the scene that was opened, to save over it. */
  defaultName: string;
  /** Called once the scene is on disk, to add it to the list of saved scenes. */
  onSaved: (name: string) => void;
  /**
   * The painter used the built-in kit (`?fixture=true`): the scene is saved into the project, but its pieces are the
   * fixture's, which the project's own kit does not have, so the Playground could not play it.
   */
  fixture?: boolean;
}

interface Saved {
  name: string;
  /** What the two scripts printed. */
  output: string;
  exported: boolean;
}

/** Saves the scene as `src/scenes/<name>.ts` (with its sheet in `sheets/scenes/`) and exports its reference image. */
export const SaveSceneModal = NiceModal.create(({ project, scene, defaultName, onSaved, fixture = false }: Props) => {
  const { modal, rootProps, contentProps } = useModalDialog();
  const { t } = useT();
  const queryClient = useQueryClient();
  const [name, setName] = useState(defaultName);
  // Saving over a scene that was opened is what the user asked for: no need to tick the box.
  const [force, setForce] = useState(defaultName !== '');
  const valid = isValidCharacterName(name);

  const save = useMutation({
    mutationFn: async (): Promise<Saved> => {
      const created = await api.run({ command: 'new-scene', project, name, scene, force });
      if (!created.ok) throw new Error(created.output);
      onSaved(name);
      const exported = await api.run({ command: 'export', project, subpath: `scenes/${name}` });
      return { name, output: [created.output, exported.ok ? exported.output : exportFailureText(exported.output, t('toasts.fixTypeErrors'))].filter(Boolean).join('\n\n'), exported: exported.ok };
    },
    // The catalog changed under the viewer whether or not the export worked.
    onSettled: (saved) => {
      // Polish, not a fix: the file change already marks a played world stale, but the Playground would show the old one
      // until it is drawn again. Dropped, a scene saved over plays as saved from the first frame.
      if (saved) queryClient.removeQueries({ queryKey: ['scene-world', project, saved.name] });
      return Promise.all([queryClient.invalidateQueries({ queryKey: ['assets'] }), queryClient.invalidateQueries({ queryKey: ['projects'] })]);
    },
  });
  const saved = save.data;

  return (
    <Dialog {...rootProps}>
      <DialogContent {...contentProps} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('modals.saveScene.title')}</DialogTitle>
          <DialogDescription>
            <Rich id="modals.saveScene.description" vars={{ name: name || t('modals.saveScene.namePlaceholder'), project }} />
          </DialogDescription>
        </DialogHeader>

        {/* A form, so Enter in the name saves. */}
        <form
          id="save-scene-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !save.isPending && !saved) save.mutate();
          }}
        >
          <FieldGroup className="gap-3">
            <Field data-invalid={(name !== '' && !valid) || undefined}>
              <FieldLabel htmlFor="scene-name">{t('modals.save.name')}</FieldLabel>
              <Input
                id="scene-name"
                className="font-mono"
                autoComplete="off"
                placeholder={t('modals.saveScene.example')}
                aria-invalid={name !== '' && !valid}
                value={name}
                disabled={save.isPending}
                onChange={(e) => { setName(e.target.value); save.reset(); }}
              />
              {name !== '' && !valid ? <FieldError>{t('modals.saveScene.invalid', { example: t('modals.saveScene.example') })}</FieldError> : <FieldDescription>{t('modals.save.hint')}</FieldDescription>}
            </Field>
            <Field orientation="horizontal">
              <Checkbox id="scene-force" checked={force} disabled={save.isPending} onCheckedChange={(checked) => setForce(checked === true)} />
              <FieldLabel htmlFor="scene-force" className="font-normal">{t('modals.save.replace')}</FieldLabel>
            </Field>
          </FieldGroup>
        </form>

        {save.isError && (
          <Alert className="min-w-0" variant="destructive">
            <AlertTitle>{t('modals.save.failed')}</AlertTitle>
            <AlertDescription><pre className="max-h-40 overflow-auto font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{save.error.message}</pre></AlertDescription>
          </Alert>
        )}
        {saved && (
          <Alert className="min-w-0" variant={saved.exported ? 'default' : 'destructive'}>
            <CheckIcon />
            <AlertTitle>{t(saved.exported ? 'modals.saveScene.saved' : 'modals.saveScene.savedExportFailed', { name: saved.name })}</AlertTitle>
            <AlertDescription>
              <pre className="max-h-40 overflow-auto font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{saved.output}</pre>
            </AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          {saved ? (
            <>
              <Button variant="outline" onClick={() => modal.hide()}>{t('common.close')}</Button>
              <Button variant="outline" asChild onClick={() => modal.hide()}>
                <Link to="/p/$project" params={{ project }} search={{ folder: 'scenes' }}>{t('modals.saveScene.seeAssets')}</Link>
              </Button>
              {/* Offered even when the export failed: the Playground plays the scene from its source, not from the export. */}
              {!fixture && (
                <Button asChild onClick={() => modal.hide()}>
                  <Link to="/p/$project/playground" params={{ project }} search={{ scene: saved.name }}>
                    <PlayIcon data-icon="inline-start" />
                    {t('modals.saveScene.play')}
                  </Link>
                </Button>
              )}
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => modal.hide()}>{t('common.cancel')}</Button>
              <Button type="submit" form="save-scene-form" disabled={!valid || save.isPending}>
                {save.isPending ? <Spinner data-icon="inline-start" /> : <SaveIcon data-icon="inline-start" />}
                {save.isPending ? t('modals.save.saving') : t('modals.save.saveAndExport')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
});
