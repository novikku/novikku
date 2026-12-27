// Novikku's own file: see src/novikku/OAuthCallbackPage.tsx.
import type { ReactNode } from 'react';
import OAuthCallbackPage from '@/novikku/OAuthCallbackPage';

export default function OneDriveCallbackLayout({ children }: { children: ReactNode }) {
  return <OAuthCallbackPage kind='onedrive'>{children}</OAuthCallbackPage>;
}
