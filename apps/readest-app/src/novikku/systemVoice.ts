import { NativeTTSClient } from '@/services/tts/NativeTTSClient';
import type { TTSClient } from '@/services/tts/TTSClient';
import { TTSUtils } from '@/services/tts/TTSUtils';
import { WebSpeechClient } from '@/services/tts/WebSpeechClient';
import { ONLINE_VOICE_BY_DEFAULT } from './readestServices';

/**
 * An online voice gets the book's text, so until the user chooses one, a system
 * voice reads (docs/novikku/decisions.md).
 */

const isSystemClient = (client: TTSClient) =>
  client.name === 'native-tts' || client.name === 'web-speech';

/**
 * The engine to take when the user has chosen none, of those that started, in
 * Readest's order. Undefined when there is no system one: Readest's rule then
 * applies, so that Read Aloud still works.
 */
export const systemDefault = (started: TTSClient[]): TTSClient | undefined =>
  ONLINE_VOICE_BY_DEFAULT ? undefined : started.find(isSystemClient);

/**
 * Says so, as a 'tts-no-voice' event, when a session failed on a system engine
 * that has no voice for the book's language.
 */
export const reportMissingSystemVoice = async (
  target: EventTarget,
  client: TTSClient,
  lang: string,
) => {
  if (ONLINE_VOICE_BY_DEFAULT || !lang || !isSystemClient(client)) return;
  const groups = await client.getVoices(lang);
  if (groups.every((group) => group.voices.length === 0)) {
    target.dispatchEvent(new CustomEvent('tts-no-voice'));
  }
};

// Kept: each new native client that starts adds a listener to the plugin.
let nativeProbe: NativeTTSClient | null = null;

/** Whether a looked-up word may be sent to the online voice. */
export const onlineWordVoiceAllowed = async (lang: string, isMobile: boolean) => {
  if (ONLINE_VOICE_BY_DEFAULT || TTSUtils.getPreferredClient(lang) === 'edge-tts') return true;
  const client = isMobile ? (nativeProbe ??= new NativeTTSClient()) : new WebSpeechClient();
  return !(client.initialized || (await client.init().catch(() => false)));
};

/**
 * The voice to take when none is remembered: the first of `candidates` that
 * speaks on the device, as a browser also lists voices of online services.
 */
export const onDeviceVoice = <Voice extends { id: string }>(
  candidates: Voice[] | undefined,
  browserVoices: { id: string; localService: boolean }[],
) =>
  ONLINE_VOICE_BY_DEFAULT
    ? candidates?.[0]
    : candidates?.find((voice) =>
        browserVoices.some((listed) => listed.id === voice.id && listed.localService),
      );
