import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useNvkTranslation } from './i18n';
import type { ConfirmConnections, ConnectionChange, ConnectionKind } from './restoreConnections';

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

interface QuestionProps {
  changes: ConnectionChange[];
  answer: (approved: ReadonlySet<string> | null) => void;
}

const ConnectionsQuestion = ({ changes, answer }: QuestionProps) => {
  const _ = useTranslation();
  const _nvk = useNvkTranslation();
  // Nothing is ticked to begin with: a server is only restored on purpose.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  const nameOf = (kind: ConnectionKind) => {
    if (kind === 'opds') return _nvk('OPDS catalog');
    if (kind === 'translator') return _nvk('Translation service');
    if (kind === 'tts') return _nvk('Speech service');
    return NAMES[kind];
  };

  const toggle = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    setTicked(next);
  };

  const describe = ({ kind, server, isNew, turnsOn }: ConnectionChange) => (
    <span className='flex min-w-0 flex-col gap-1 text-sm'>
      <span className='font-medium'>{nameOf(kind)}</span>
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
      {turnsOn && (
        <span className='text-base-content/70'>{_nvk('Switches this connection on')}</span>
      )}
      {server?.scheme === 'http' && (
        <span className='font-medium'>{_nvk('Not encrypted (http)')}</span>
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
      {server?.problem === 'unreadable' && (
        <span className='font-medium'>
          {_nvk("The address can't be read, so it won't be restored.")}
        </span>
      )}
      {server?.problem === 'not-web' && (
        <span className='font-medium'>{_nvk("Not a web address, so it won't be restored.")}</span>
      )}
    </span>
  );

  return (
    <div className='space-y-3'>
      <h3 className='font-bold'>{_nvk('This backup connects to servers')}</h3>
      <p className='text-base-content/70 text-sm'>
        {_nvk(
          'Check each server. Only the ones you tick are restored. For the others, this device keeps its own settings.',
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

/** The restore window's question: pass `confirmConnections` to the restore. */
export function useConnectionsQuestion() {
  const [question, setQuestion] = useState<QuestionProps | null>(null);
  const confirmConnections: ConfirmConnections = (changes) =>
    new Promise((resolve) => {
      setQuestion({
        changes,
        answer: (approved) => {
          setQuestion(null);
          resolve(approved);
        },
      });
    });
  return {
    confirmConnections,
    connectionsQuestion: question && <ConnectionsQuestion {...question} />,
  };
}
