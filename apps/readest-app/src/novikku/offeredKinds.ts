/** Which kinds of connection this build offers; a restore brings no other. */
import { isTauriAppPlatform } from '@/services/environment';
import { SIGN_IN_OFFERED } from './readestServices';
import type { ConnectionKind } from './restoreConnections';

// To call `oauthClients.ts` once the identity task is merged.
export const isKindOffered = (kind: ConnectionKind): boolean =>
  // On the web, Notion needs a Readest sign-in, so its row is hidden there.
  kind !== 'notion' || SIGN_IN_OFFERED || isTauriAppPlatform();
