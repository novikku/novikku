import { useState } from 'react';
import Alert from '@/components/Alert';
import { useThemeStore } from '@/store/themeStore';
import { useNvkTranslation } from './i18n';
import { useOutsideClips } from './outsideClips';

/** A tap to turn the page can already be on its way when the question appears. */
const DEAF_MS = 500;

const Question = ({ host, answer }: { host: string; answer: (save: boolean) => void }) => {
  const _nvk = useNvkTranslation();
  const { safeAreaInsets } = useThemeStore();
  const [shownAt] = useState(() => Date.now());

  return (
    <div
      className='fixed bottom-0 left-0 right-0 z-50 flex justify-center'
      style={{ paddingBottom: `${(safeAreaInsets?.bottom || 0) + 16}px` }}
      onClickCapture={(event) => {
        if (Date.now() - shownAt < DEAF_MS) event.stopPropagation();
      }}
    >
      <Alert
        title={_nvk('Save this page to your library?')}
        message={_nvk(
          'Another app or a web page sent this link. Novikku will open it to save the page.',
        )}
        confirmLabel={_nvk('Save page')}
        confirmButtonClassName='btn-contrast'
        onCancel={() => answer(false)}
        onConfirm={() => {
          // The alert takes Enter pressed anywhere in the window for a yes. This
          // question opens on its own, so only its button will do.
          if (!(window.event instanceof KeyboardEvent)) answer(true);
        }}
      >
        <bdi dir='ltr' className='break-all text-start text-sm font-medium'>
          {host}
        </bdi>
      </Alert>
    </div>
  );
};

/** Asks before a page is loaded because a link from outside the app said so. */
const OutsideClipQuestion = () => {
  const question = useOutsideClips(({ waiting }) => waiting[0]);
  // A new question starts with its own buttons and its own half second.
  return question ? <Question key={question.id} {...question} /> : null;
};

export default OutsideClipQuestion;
