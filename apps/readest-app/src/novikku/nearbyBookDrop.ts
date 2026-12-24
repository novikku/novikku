import { isLocalSendEnabled } from '@/services/localsend/devicePrefs';
import { NEARBY_BOOKDROP_ON_BY_DEFAULT } from './readestServices';

/**
 * Whether the library offers to send books to a nearby device. While BookDrop
 * is off by default it always does, so the feature can be found: the device
 * picker then asks the user to turn it on.
 */
export function isSendNearbyOffered(): boolean {
  return !NEARBY_BOOKDROP_ON_BY_DEFAULT || isLocalSendEnabled();
}
