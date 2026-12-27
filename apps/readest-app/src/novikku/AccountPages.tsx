'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { SIGN_IN_OFFERED } from '@/novikku/readestServices';

/**
 * Wraps the pages that need a Readest account (sign-in, account, device link,
 * send, shared book). While sign-in is off they show nothing and go to the
 * library; the pages themselves are not mounted.
 */
export default function AccountPages({ children }: { children: ReactNode }) {
  const router = useRouter();

  useEffect(() => {
    if (!SIGN_IN_OFFERED) router.replace('/library');
  }, [router]);

  return SIGN_IN_OFFERED ? children : null;
}
