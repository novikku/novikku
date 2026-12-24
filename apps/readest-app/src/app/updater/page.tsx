'use client';

import { Suspense } from 'react';
import { UpdaterContent } from '@/components/UpdaterWindow';
import { useTheme } from '@/hooks/useTheme';
import Spinner from '@/components/Spinner';
import { READEST_UPDATER_OFFERED } from '@/novikku/readestServices';
import { UpdateContent } from '@/novikku/updater';

const UpdaterPage = () => {
  useTheme();

  return (
    <Suspense
      fallback={
        <div className='fixed inset-0 z-50 flex items-center justify-center'>
          <Spinner loading />
        </div>
      }
    >
      <div className='bg-base-100 px-12 py-4'>
        {/* NVK --> */}
        {/* <UpdaterContent /> */}
        {READEST_UPDATER_OFFERED ? <UpdaterContent /> : <UpdateContent />}
        {/* NVK <-- */}
      </div>
    </Suspense>
  );
};

export default UpdaterPage;
