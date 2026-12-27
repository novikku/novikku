import { Metadata } from 'next';
import AccountPages from '@/novikku/AccountPages';

export const metadata: Metadata = {
  title: 'Account & Sign In',
  description:
    'Sign in to your Readest account or manage your subscription, cloud library storage, and account settings.',
};

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  // NVK -->
  return <AccountPages>{children}</AccountPages>;
  // return <>{children}</>;
  // NVK <--
}
