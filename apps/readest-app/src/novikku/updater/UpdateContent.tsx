/** What the update window and About show of a check. */
import clsx from 'clsx';
import { Channel, invoke } from '@tauri-apps/api/core';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import Link from '@/components/Link';
import { useTranslation } from '@/hooks/useTranslation';
import { useNvkTranslation } from '@/novikku/i18n';
import { getLocale } from '@/utils/misc';
import { getAppVersion } from '@/utils/version';
import {
  lastCheck,
  lastSuccessfulCheck,
  recentCheck,
  rememberNotesShown,
  type UpdateCheck,
} from './check';
import { serialDate, type Release } from './releaseIndex';

(globalThis as { __nvkUpdaterContent?: string }).__nvkUpdaterContent = 'NVK_MODULE:updater';

// An e-ink panel shows only a couple of frames a second.
const EINK_PROGRESS_INTERVAL_MS = 500;
const MB = 1024 * 1024;

const format = (date: Date) => date.toLocaleDateString(getLocale(), { dateStyle: 'medium' });

/** The date of the release list, or its number if that is no date. */
const listDate = ({ serial }: UpdateCheck) => {
  const date = serialDate(serial);
  return date ? format(date) : `${serial}`;
};

const RELEASES = 'https://github.com/novikku/novikku/releases';

/**
 * The way out where the app can't update itself: at all, or this time. Some failures
 * no later check can end, such as a list that only a newer app reads.
 */
const DownloadPage = ({ version, className }: { version?: string; className: string }) => {
  const _nvk = useNvkTranslation();
  return (
    <Link href={version ? `${RELEASES}/tag/v${version}` : RELEASES} className={className}>
      {_nvk('Open the download page')}
    </Link>
  );
};

const useFailure = () => {
  const _ = useTranslation();
  const _nvk = useNvkTranslation();
  const done = lastSuccessfulCheck();
  return [
    _('Failed to check for updates'),
    ...(done ? [_nvk('Last successful check: {{date}}', { date: format(done) })] : []),
  ];
};

const useNothingNewer = () => {
  const _nvk = useNvkTranslation();
  return (check: UpdateCheck) =>
    check.kind === 'no-releases'
      ? _nvk('Novikku has no releases for this kind of installation.')
      : _nvk('The release list of {{date}} has nothing newer for this device.', {
          date: listDate(check),
        });
};

/** About's line for a check that found nothing to tell, or failed. */
export const CheckResult = ({ failed }: { failed: boolean }) => {
  const failure = useFailure();
  const nothingNewer = useNothingNewer();
  const check = lastCheck();
  if (failed) {
    return (
      <>
        <span>{failure.join(' · ')}</span> · <DownloadPage className='underline' />
      </>
    );
  }
  return check && <>{nothingNewer(check)}</>;
};

const Notes = ({ release }: { release: Release }) => {
  const _ = useTranslation();
  return (
    <div className='text-base-content text-sm'>
      <h3 className='mb-2 font-bold'>{_('Changelog')}</h3>
      <div className='not-eink:bg-base-200 not-eink:px-4 mb-4 rounded-lg pb-2 pt-4'>
        <h4 className='mb-2 font-bold'>
          {release.version} ({format(new Date(`${release.date}T00:00:00`))})
        </h4>
        <ul className='list-disc space-y-1 ps-6 text-sm'>
          {release.notes.map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};

interface Progress {
  downloaded: number;
  total: number | null;
}

/** The install that is running. It outlives the window, which can be opened again. */
let running: {
  done: Promise<void>;
  progress: Progress;
  show?: (progress: Progress) => void;
} | null = null;

const startInstall = (version: string) => {
  const onProgress = new Channel<Progress>();
  // Everything but the version is the native side's to decide. Where it replaces the
  // app, this does not return.
  const done = invoke<void>('install_release', { version, onProgress });
  const install: NonNullable<typeof running> = { done, progress: { downloaded: 0, total: null } };
  onProgress.onmessage = (progress) => {
    install.progress = progress;
    install.show?.(progress);
  };
  running = install;
  done.finally(() => (running = null)).catch(() => {});
};

const Install = ({ version }: { version: string }) => {
  const _ = useTranslation();
  const [state, setState] = useState<'ready' | 'installing' | 'handed-on' | 'failed'>(
    running ? 'installing' : 'ready',
  );
  const [progress, setProgress] = useState<Progress>(
    running?.progress ?? { downloaded: 0, total: null },
  );

  const follow = async () => {
    if (!running) return;
    // The attribute that the e-ink styles key on.
    const isEink = document.documentElement.dataset['eink'] === 'true';
    let shownAt = 0;
    running.show = (next) => {
      const now = Date.now();
      if (isEink && now - shownAt < EINK_PROGRESS_INTERVAL_MS && next.downloaded !== next.total) {
        return;
      }
      shownAt = now;
      setProgress(next);
    };
    setProgress(running.progress);
    setState('installing');
    try {
      await running.done;
      setState('handed-on');
    } catch (error) {
      console.error('Failed to download and install update:', error);
      setState('failed');
    }
  };
  useEffect(() => {
    void follow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const install = () => {
    startInstall(version);
    void follow();
  };

  const megabytes = (bytes: number | null) => `${Math.floor((bytes ?? 0) / MB)} MB`;
  const { downloaded, total } = progress;
  return (
    <div className='flex w-full flex-row items-center justify-end gap-4'>
      {state === 'failed' && (
        <div role='alert' className='grow text-sm'>
          <p className='text-error font-bold'>{_('Failed to download and install update')}</p>
          <DownloadPage className='underline' />
        </div>
      )}
      {(state === 'installing' || state === 'handed-on') && (
        <div className='flex grow flex-col'>
          <progress
            className='progress my-1 h-4 w-full'
            value={state === 'handed-on' ? 100 : total ? (downloaded / total) * 100 : 0}
            max='100'
          ></progress>
          <p className='text-base-content/75 flex items-center justify-center text-sm'>
            {state === 'handed-on' || downloaded === total
              ? _('Download finished')
              : _('Downloading {{downloaded}} of {{contentLength}}', {
                  downloaded: megabytes(downloaded),
                  contentLength: megabytes(total),
                })}
          </p>
        </div>
      )}
      <button
        disabled={state === 'installing'}
        className={clsx(
          'btn btn-warning px-6 font-bold',
          state === 'installing' ? 'btn-disabled' : 'eink-contrast',
        )}
        onClick={install}
      >
        {_('DOWNLOAD & INSTALL')}
      </button>
    </div>
  );
};

/** The body of the update window, or of "What's New" with `notesOnly`. */
export const UpdateContent = ({ notesOnly = false }: { notesOnly?: boolean }) => {
  const _ = useTranslation();
  const _nvk = useNvkTranslation();
  const failure = useFailure();
  const nothingNewer = useNothingNewer();
  const [check, setCheck] = useState<UpdateCheck | 'failed' | null>(null);
  const currentVersion = getAppVersion();

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    recentCheck().then(
      (result) => {
        // Seen here, the notes are not news after the update.
        if (result.kind === 'offer') rememberNotesShown(result.release.version);
        setCheck(result);
      },
      (error) => {
        console.warn('Update check failed', error);
        setCheck('failed');
      },
    );
  }, []);

  if (!check || check === 'failed') {
    return (
      <div className='text-base-content flex min-h-56 flex-col items-center justify-center gap-2 text-center text-sm'>
        {check ? (
          <>
            {failure.map((line) => (
              <p key={line}>{line}</p>
            ))}
            <DownloadPage className='underline' />
          </>
        ) : (
          <p>{_('Checking for updates...')}</p>
        )}
      </div>
    );
  }

  const offer = !notesOnly && check.kind === 'offer' ? check : null;
  const release = notesOnly ? check.installed : offer?.release;
  return (
    <div className='bg-base-100 flex justify-center'>
      <div className='flex w-full max-w-2xl flex-col gap-4'>
        <div className='flex flex-col justify-center gap-4 sm:flex-row sm:items-start'>
          <div className='flex items-center justify-center'>
            <Image src='/icon.png' alt='Logo' className='h-20 w-20' width={64} height={64} />
          </div>
          <div className='text-base-content flex grow flex-col gap-2 text-sm'>
            <h2 className='text-center font-bold sm:text-start'>
              {offer
                ? _('A new version of Novikku is available!')
                : _('Version {{version}}', { version: currentVersion })}
            </h2>
            {check.withdrawn && !notesOnly && (
              <p role='alert' className='text-error font-bold'>
                {offer
                  ? _nvk('The version you are using was withdrawn. Please install this one.')
                  : _nvk('The version you are using was withdrawn, and there is no other yet.')}
              </p>
            )}
            {offer?.urgent && <p className='font-bold'>{_nvk('This is an urgent update.')}</p>}
            {offer && (
              <p>
                {_('Novikku {{newVersion}} is available (installed version {{currentVersion}}).', {
                  newVersion: offer.release.version,
                  currentVersion,
                })}
              </p>
            )}
            {!notesOnly && (
              <p className='text-base-content/75'>
                {offer
                  ? _nvk('From the release list of {{date}}', { date: listDate(check) })
                  : nothingNewer(check)}
              </p>
            )}
            {offer &&
              (offer.canInstall ? (
                <Install version={offer.release.version} />
              ) : (
                <div className='flex justify-end'>
                  <DownloadPage
                    version={offer.release.version}
                    className='btn btn-contrast btn-sm'
                  />
                </div>
              ))}
          </div>
        </div>
        {!!release?.notes.length && <Notes release={release} />}
      </div>
    </div>
  );
};
