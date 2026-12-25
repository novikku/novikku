'use client';

import React from 'react';

interface PageFooterProps {
  tagline: string;
}

export const PageFooter: React.FC<PageFooterProps> = ({ tagline }) => (
  <p className='text-base-content/50 mt-6 text-center text-xs'>
    <a
      // NVK -->
      // href='https://readest.com'
      href='https://github.com/novikku/novikku'
      // NVK <--
      className='hover:text-base-content/80 font-medium transition-colors'
      target='_blank'
      rel='noopener'
    >
      Novikku
    </a>
    <span className='mx-1.5'>·</span>
    <span>{tagline}</span>
  </p>
);
