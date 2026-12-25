import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useNvkTranslation } from './i18n';
import type { ConfirmConnections, ConnectionChange, ConnectionKind } from './restoreConnections';
import type { LeftOut } from './restoreValues';

// Names of products are the same in every language.
const NAMES: Partial<Record<ConnectionKind, string>> = {
  kosync: 'KOReader Sync',
  bookorbit: 'BookOrbit',
  grimmory: 'Grimmory',
  readwise: 'Readwise',
  hardcover: 'Hardcover',
  pagebound: 'Pagebound',
  notion: 'Notion',
  s3: 'S3',
  webdav: 'WebDAV',
  neodb: 'NeoDB',
  icloud: 'iCloud Drive',
  openrouter: 'OpenRouter',
  aiGateway: 'Vercel AI Gateway',
  ollama: 'Ollama',
  audiobookshelf: 'Audiobookshelf',
};

// These send or fetch, but keep nothing of the user's on the server.
const KEEPS_NOTHING: ReadonlySet<ConnectionKind> = new Set([
  'opds',
  'ollama',
  'openrouter',
  'translator',
  'tts',
]);

/** `text` with `token` kept left to right, so a right-to-left sentence can't reorder it. */
const leftToRight = (text: string, token: string) =>
  text.split(token).flatMap((part, i) =>
    i === 0
      ? [part]
      : [
          <bdi key={i} dir='ltr'>
            {token}
          </bdi>,
          part,
        ],
  );

interface QuestionProps {
  changes: ConnectionChange[];
  answer: (approved: ReadonlySet<string> | null) => void;
}

const ConnectionsQuestion = ({ changes, answer }: QuestionProps) => {
  const _ = useTranslation();
  const _nvk = useNvkTranslation();
  // Nothing is ticked to begin with: a server is only restored on purpose.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  const nameOf = (kind: ConnectionKind, count?: number) => {
    if (kind === 'savedStyles') return _nvk('Custom styles saved with {{count}} books', { count });
    if (kind === 'opds') return _nvk('OPDS catalog');
    if (kind === 'translator') return _nvk('Translation service');
    if (kind === 'tts') return _nvk('Speech service');
    if (kind === 'appStyle') return _nvk('Custom style for the app');
    if (kind === 'bookStyle') return _nvk('Custom style for books');
    return NAMES[kind];
  };

  // The button that was pressed is gone: carry the focus over to the question.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const toggle = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    setTicked(next);
  };

  const describe = ({
    kind,
    server,
    isNew,
    turnsOn,
    blocked,
    otherAccount,
    otherPlace,
    unverifiedCert,
    extraHeaders,
    count,
    appStyle,
  }: ConnectionChange) => (
    <span className='flex min-w-0 flex-col gap-1 text-sm'>
      <span className='font-medium'>{nameOf(kind, count)}</span>
      {server && !server.problem && (
        // The whole host, never cut short: its end says whose server it is.
        <span dir='ltr' className='break-all font-mono rtl:text-right'>
          {server.scheme === 'https' ? server.host : `${server.scheme}://${server.host}`}
        </span>
      )}
      {server && !server.problem && (
        <span className='text-base-content/70'>
          {isNew ? _nvk('New connection') : _nvk("Changes this device's connection")}
        </span>
      )}
      {turnsOn && !blocked && (
        <span className='text-base-content/70'>{_nvk('Switches this connection on')}</span>
      )}
      {server && !server.problem && (
        <>
          {otherAccount && (
            <span className='font-medium'>{_nvk('Signs in with a different account or key')}</span>
          )}
          {otherPlace && (
            <span className='font-medium'>
              {KEEPS_NOTHING.has(kind)
                ? _nvk('Uses a different address on this server')
                : _nvk('Stores your data in a different place')}
            </span>
          )}
          {unverifiedCert && (
            <span className='font-medium'>
              {_nvk("Accepts certificates that can't be verified")}
            </span>
          )}
          {extraHeaders && (
            <span className='font-medium'>{_nvk('Sends extra headers with each request')}</span>
          )}
        </>
      )}
      {(kind === 'appStyle' || kind === 'bookStyle' || kind === 'savedStyles') && (
        <span className='font-medium'>
          {_nvk(
            'Can load pictures and fonts from the internet, and could send out what is on screen',
          )}
        </span>
      )}
      {(kind === 'appStyle' || appStyle) && (
        <span className='text-base-content/70'>{_nvk('Changes how the app looks')}</span>
      )}
      {server?.scheme === 'http' && (
        <span className='font-medium'>{leftToRight(_nvk('Not encrypted (http)'), 'http')}</span>
      )}
      {server?.userinfo && (
        <span className='font-medium'>
          {_nvk(
            'The address has a sign-in before the server name. The server is the one shown above.',
          )}
        </span>
      )}
      {server?.lookalike && (
        <span className='font-medium'>
          {_nvk('The server name uses non-Latin characters, which can imitate another name.')}
        </span>
      )}
      {server?.problem && (
        <span className='font-medium'>
          {leftToRight(
            _nvk("The address can't be used, so it won't be restored. It may be missing https://."),
            'https://',
          )}
        </span>
      )}
    </span>
  );

  return (
    <div className='space-y-3'>
      <h3 ref={heading} tabIndex={-1} className='font-bold focus:outline-hidden'>
        {_nvk('Check before restoring')}
      </h3>
      <p className='text-base-content/70 text-sm'>
        {_nvk(
          'This backup connects to servers or changes custom styles. Only what you tick is restored. For the rest, this device keeps its own settings.',
        )}
      </p>
      <ul className='space-y-2'>
        {changes.map((change) => (
          <li key={change.id} className='eink-bordered border-base-300 rounded-lg border p-3'>
            {change.blocked ? (
              describe(change)
            ) : (
              <label className='flex cursor-pointer items-start gap-3'>
                <input
                  type='checkbox'
                  checked={ticked.has(change.id)}
                  onChange={(e) => toggle(change.id, e.target.checked)}
                  className='checkbox checkbox-sm shrink-0'
                />
                {describe(change)}
              </label>
            )}
          </li>
        ))}
      </ul>
      <div className='flex gap-3 pt-2'>
        <button type='button' className='btn btn-ghost flex-1' onClick={() => answer(null)}>
          {_('Cancel')}
        </button>
        <button type='button' className='btn btn-contrast flex-1' onClick={() => answer(ticked)}>
          {_nvk('Continue Restore')}
        </button>
      </div>
    </div>
  );
};

/**
 * The restore window's question: pass `confirmConnections` to the restore.
 * Closing the window by any route, or unmounting it, cancels a restore that has
 * asked or is about to.
 */
export function useConnectionsQuestion(isOpen: boolean) {
  const _nvk = useNvkTranslation();
  const [question, setQuestion] = useState<QuestionProps | null>(null);
  const [skipped, setSkipped] = useState({ connections: 0, styles: 0 });
  const [leftOut, setLeftOut] = useState<LeftOut[]>([]);
  const nameOfLeft = (kind: LeftOut) => {
    switch (kind) {
      case 'appLock':
        return _nvk('app lock');
      case 'translation':
        return _nvk('automatic translation');
      case 'discord':
        return _nvk('Discord presence');
      case 'scripts':
        return _nvk('scripts in books');
      case 'templates':
        return _nvk('note templates');
      case 'bookStyles':
        return _nvk('styles saved with a book');
      case 'patternRules':
        return _nvk('pattern rules for proofreading');
      case 'connections':
        return _nvk('connections this version does not offer');
      case 'sending':
        return _nvk('sync and update choices');
      case 'networkPaths':
        return _nvk('files on network shares');
      case 'privateFeeds':
        return _nvk('feeds on a private network');
    }
  };
  const pending = useRef<QuestionProps['answer'] | null>(null);
  const closings = useRef(0);
  // A restore belongs to the opening of the window that started it.
  const openedAt = closings.current;

  // Handled here and not in the window's `onClose`: `Dialog` keeps the one it was
  // opened with for Escape and Back.
  useEffect(() => {
    if (!isOpen) return;
    return () => {
      closings.current++;
      pending.current?.(null);
    };
  }, [isOpen]);

  const confirmConnections: ConfirmConnections = (changes) =>
    new Promise((resolve) => {
      if (openedAt !== closings.current) return resolve(null);
      const settle: QuestionProps['answer'] = (approved) => {
        pending.current = null;
        setQuestion(null);
        resolve(approved);
      };
      pending.current = settle;
      setQuestion({
        changes,
        answer: (approved) => {
          if (approved) {
            // Styles saved with books are named with what else was left out.
            const left = changes.filter(
              (c) => c.kind !== 'savedStyles' && (c.blocked || !approved.has(c.id)),
            );
            const styles = left.filter((c) => c.kind === 'appStyle' || c.kind === 'bookStyle');
            setSkipped({ connections: left.length - styles.length, styles: styles.length });
          }
          settle(approved);
        },
      });
    });
  return {
    confirmConnections,
    cancelQuestion: () => pending.current?.(null),
    /** Whether the window has stayed open since this render, as at a click. */
    stillOpen: () => openedAt === closings.current,
    connectionsQuestion: question && <ConnectionsQuestion {...question} />,
    /** What the finished restore left out, for the success message. */
    noteLeftOut: (kinds: LeftOut[] = []) => setLeftOut(kinds),
    skippedNotice: (!!skipped.connections || !!skipped.styles || !!leftOut.length) && (
      <span className='mt-2 block'>
        {!!skipped.connections && (
          <span className='block'>
            {_nvk('{{count}} connections were not restored. This device kept its own settings.', {
              count: skipped.connections,
            })}
          </span>
        )}
        {!!skipped.styles && (
          <span className='block'>{_nvk('Custom styles you did not tick were not restored.')}</span>
        )}
        {!!leftOut.length && (
          <span className='block'>
            {_nvk('Not restored from the backup: {{items}}. Set them again if you used them.', {
              items: leftOut.map(nameOfLeft).join(', '),
            })}
          </span>
        )}
      </span>
    ),
    forgetSkipped: () => {
      setSkipped({ connections: 0, styles: 0 });
      setLeftOut([]);
    },
  };
}
