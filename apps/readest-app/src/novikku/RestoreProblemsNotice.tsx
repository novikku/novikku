import { useNvkTranslation } from './i18n';
import type { RestoreProblemSummary } from './restoreProblems';

/** What a finished restore could not restore, and why. */
export const RestoreProblemsNotice = ({ problems }: { problems: RestoreProblemSummary }) => {
  const _nvk = useNvkTranslation();
  const { damagedBooks, damagedFiles, unreadBooks, unreadFiles, oversizeBooks, oversizeFiles } =
    problems;
  return (
    <span className='mt-2 block'>
      {!!damagedBooks && (
        <span className='block'>
          {_nvk(
            '{{count}} books could not be fully restored: some of their files in the backup are damaged, and those files were not written.',
            { count: damagedBooks },
          )}
        </span>
      )}
      {!!damagedFiles.length && (
        <span className='block break-all'>
          {_nvk('Not restored because they are damaged in the backup: {{files}}', {
            files: damagedFiles.join(', '),
          })}
        </span>
      )}
      {!!unreadBooks && (
        <span className='block'>
          {_nvk(
            '{{count}} books could not be fully restored because some of their files could not be read from the backup.',
            { count: unreadBooks },
          )}
        </span>
      )}
      {!!unreadFiles.length && (
        <span className='block break-all'>
          {_nvk('Not restored because they could not be read from the backup: {{files}}', {
            files: unreadFiles.join(', '),
          })}
        </span>
      )}
      {!!oversizeBooks && (
        <span className='block'>
          {_nvk(
            '{{count}} books could not be fully restored because their files in the backup are too large.',
            { count: oversizeBooks },
          )}
        </span>
      )}
      {!!oversizeFiles.length && (
        <span className='block break-all'>
          {_nvk('Not restored because they are too large: {{files}}', {
            files: oversizeFiles.join(', '),
          })}
        </span>
      )}
    </span>
  );
};
