import { isWebAppPlatform } from '@/services/environment';
import { OAUTH_CLIENT_IDS } from './oauthClients';

// Next.js fills in `process.env['…']` only where the whole name is written out.
const CLIENT_IDS: Record<keyof typeof OAUTH_CLIENT_IDS, () => string> = {
  google: () => process.env['NEXT_PUBLIC_GOOGLE_CLIENT_ID'] || OAUTH_CLIENT_IDS.google,
  googleWeb: () => process.env['NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID'] || OAUTH_CLIENT_IDS.googleWeb,
  microsoft: () => process.env['NEXT_PUBLIC_MICROSOFT_CLIENT_ID'] || OAUTH_CLIENT_IDS.microsoft,
  dropbox: () => process.env['NEXT_PUBLIC_DROPBOX_APP_KEY'] || OAUTH_CLIENT_IDS.dropbox,
  hardcover: () => process.env['NEXT_PUBLIC_HARDCOVER_CLIENT_ID'] || OAUTH_CLIENT_IDS.hardcover,
};

/** This build's client ID, or an empty string when it has none. */
export const getOAuthClientId = (client: keyof typeof OAUTH_CLIENT_IDS): string =>
  CLIENT_IDS[client]();

export type OAuthSyncKind = 'gdrive' | 'onedrive' | 'dropbox' | 'hardcover';

const isOAuthSyncKind = (kind: string): kind is OAuthSyncKind =>
  kind === 'gdrive' || kind === 'onedrive' || kind === 'dropbox' || kind === 'hardcover';

/**
 * Whether this build offers a sync provider. One that signs in with OAuth needs a
 * client ID; the others (WebDAV, S3, iCloud) are always offered. A setting may
 * still say that a provider is on when it isn't offered: settings are restored
 * from backups and come from other windows.
 */
export const isOAuthSyncOffered = (kind: string): boolean => {
  if (!isOAuthSyncKind(kind)) return true;
  if (kind === 'gdrive') return !!getOAuthClientId(isWebAppPlatform() ? 'googleWeb' : 'google');
  return !!getOAuthClientId(kind === 'onedrive' ? 'microsoft' : kind);
};
