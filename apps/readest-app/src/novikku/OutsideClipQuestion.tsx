import Alert from '@/components/Alert';
import { useThemeStore } from '@/store/themeStore';
import { useNvkTranslation } from './i18n';
import { useOutsideClips } from './outsideClips';

/** Asks before a page is loaded because a link from outside the app said so. */
const OutsideClipQuestion = () => {
  const _nvk = useNvkTranslation();
  const { safeAreaInsets } = useThemeStore();
  const question = useOutsideClips(({ waiting }) => waiting[0]);
  if (!question) return null;

  return (
    <div
      className='fixed bottom-0 left-0 right-0 z-50 flex justify-center'
      style={{ paddingBottom: `${(safeAreaInsets?.bottom || 0) + 16}px` }}
    >
      <Alert
        // A new question starts with its own buttons, not the pressed ones.
        key={question.id}
        title={_nvk('Save this page to your library?')}
        message={_nvk(
          'Another app or a web page sent this link. Novikku will open it to save the page.',
        )}
        confirmLabel={_nvk('Save page')}
        confirmButtonClassName='btn-contrast'
        onCancel={() => question.answer(false)}
        onConfirm={() => {
          // The alert takes Enter pressed anywhere in the window for a yes. This
          // question opens on its own, so only its button will do.
          if (!(window.event instanceof KeyboardEvent)) question.answer(true);
        }}
      >
        <bdi dir='ltr' className='break-all text-start text-sm font-medium'>
          {question.host}
        </bdi>
      </Alert>
    </div>
  );
};

export default OutsideClipQuestion;
