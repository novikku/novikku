// Novikku's own file: see src/novikku/OAuthCallbackPage.tsx.
import type { ReactNode } from 'react';
import OAuthCallbackPage from '@/novikku/OAuthCallbackPage';

export default function GDriveCallbackLayout({ children }: { children: ReactNode }) {
  return <OAuthCallbackPage kind='gdrive'>{children}</OAuthCallbackPage>;
}
