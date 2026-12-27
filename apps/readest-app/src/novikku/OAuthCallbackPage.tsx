'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { isOAuthSyncOffered, type OAuthSyncKind } from '@/novikku/oauthSync';

/**
 * Wraps the page a web sign-in to a sync provider returns to. Where the provider
 * isn't offered it goes to the library, and the page itself is not mounted, so it
 * reads no answer and switches nothing on.
 */
export default function OAuthCallbackPage(props: { kind: OAuthSyncKind; children: ReactNode }) {
  const router = useRouter();
  const offered = isOAuthSyncOffered(props.kind);

  useEffect(() => {
    if (!offered) router.replace('/library');
  }, [offered, router]);

  return offered ? props.children : null;
}
