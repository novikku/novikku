import type { TTSClient } from '@/services/tts/TTSClient';
import { TTSUtils } from '@/services/tts/TTSUtils';
import { normalizedLangCode } from '@/utils/lang';
import { ONLINE_VOICE_BY_DEFAULT } from './readestServices';

/**
 * An online voice gets the book's text, so it reads only once the user has
 * chosen it (docs/novikku/decisions.md). Until then a system voice does, and
 * where the system has none, nothing does.
 */

export const isSystemClient = (client: TTSClient) =>
  client.name === 'native-tts' || client.name === 'web-speech';

/**
 * The engine to take when the user has chosen none: a system one of those that
 * started, else web speech, which then says it has no voice.
 */
export const systemDefault = (started: TTSClient[], webSpeech: TTSClient): TTSClient | undefined =>
  ONLINE_VOICE_BY_DEFAULT ? undefined : (started.find(isSystemClient) ?? webSpeech);

/**
 * The first of a book's language tags, or '' for none: the dictionary popup
 * passes the book's `language` as declared, which may be a list.
 */
export const firstLanguageTag = (lang: string | string[]) =>
  (Array.isArray(lang) ? lang[0] : lang) ?? '';

export const onlineVoiceChosen = (lang: string | string[]) =>
  ONLINE_VOICE_BY_DEFAULT || TTSUtils.getPreferredClient(firstLanguageTag(lang)) === 'edge-tts';

// Tags of one spoken language, where a voice of any reads the others: Norwegian
// and its two written forms, Tagalog and Filipino. The start check and the
// choice of a voice both go by this list.
const SPOKEN_AS_ONE = [
  ['nb', 'nn', 'no'],
  ['tl', 'fil'],
];

const formsOf = (lang: string) =>
  SPOKEN_AS_ONE.find((forms) => forms.includes(normalizedLangCode(lang)));

const spokenCode = (lang: string) => formsOf(lang)?.[0] ?? normalizedLangCode(lang);

/**
 * The tag to look for voices of `lang` under: a Norwegian or Tagalog book takes
 * the form the device has a voice in, its own first.
 */
export const voiceLangFor = (lang: string, voices: { lang: string; localService?: boolean }[]) => {
  const forms = formsOf(lang);
  if (ONLINE_VOICE_BY_DEFAULT || !forms) return lang;
  const onDevice = voices
    .filter((voice) => voice.localService !== false)
    .map((voice) => normalizedLangCode(TTSUtils.normalizeVoiceLang(voice.lang)));
  return [normalizedLangCode(lang), ...forms].find((code) => onDevice.includes(code)) ?? lang;
};

/** `unknown`: a browser that lists no voice at all, which may only be early. */
export type SystemVoiceState = 'found' | 'missing' | 'unknown';

/**
 * Whether the system engine `client` has a voice for `lang`. 'found' for any
 * other engine, which is not the system's to answer for.
 */
export const systemVoiceFor = async (
  client: TTSClient,
  lang: string,
): Promise<SystemVoiceState> => {
  const code = spokenCode(lang);
  if (ONLINE_VOICE_BY_DEFAULT || !code || !isSystemClient(client)) return 'found';
  if (!client.initialized) return 'missing';
  let voices: { lang: string; disabled?: boolean }[];
  // A browser lists its voices when it likes, and the client keeps the list it
  // had at start: ask the browser again, which also says which are online.
  const live =
    client.name === 'web-speech' ? (window.speechSynthesis?.getVoices?.() ?? []) : undefined;
  if (live?.length) {
    const picked = TTSUtils.getPreferredVoice(client.name, lang);
    voices = live
      .filter((voice) => voice.localService || (voice.voiceURI || voice.name) === picked)
      .map((voice) => ({ lang: TTSUtils.normalizeVoiceLang(voice.lang) }));
  } else {
    voices = await client.getAllVoices();
    // The native engines answer once they have started: empty is empty.
    if (!voices.length && client.name === 'web-speech') return 'unknown';
  }
  return voices.some((voice) => !voice.disabled && spokenCode(voice.lang) === code)
    ? 'found'
    : 'missing';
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

/**
 * The last resort where no voice of the language is on the device: an utterance
 * with no voice set lets the browser choose one, which may be online.
 */
export const anyDeviceVoice = (browserVoices: { id: string; localService: boolean }[]) =>
  ONLINE_VOICE_BY_DEFAULT ? undefined : browserVoices.find((voice) => voice.localService)?.id;

/** An audio download speaks with the engine that reads, or not at all. */
export const offlineAudioAllowed = (downloader: TTSClient, reading: TTSClient) =>
  ONLINE_VOICE_BY_DEFAULT || downloader === reading;

const NO_ONLINE_VOICE_CHOSEN = 'No online voice chosen';
const ONLINE_ENGINES = ['edge-tts', 'readest-tts', 'custom-tts'];

/** A library download has no engine reading: `preferred` must be an online one. */
export const requireOnlineVoice = (preferred: string | null) => {
  if (!ONLINE_VOICE_BY_DEFAULT && !ONLINE_ENGINES.includes(preferred ?? '')) {
    throw new Error(NO_ONLINE_VOICE_CHOSEN);
  }
};

export const isNoOnlineVoiceChosen = (error: unknown) =>
  error instanceof Error && error.message === NO_ONLINE_VOICE_CHOSEN;
