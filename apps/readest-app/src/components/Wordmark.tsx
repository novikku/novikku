const MASK = 'url(/wordmark.svg) center / contain no-repeat';

/** The Novikku wordmark, in the theme's text color. */
const Wordmark = () => (
  <span
    role='img'
    aria-label='Novikku'
    className='bg-base-content block h-8 w-[156px]'
    style={{ WebkitMask: MASK, mask: MASK }}
  />
);

export default Wordmark;
