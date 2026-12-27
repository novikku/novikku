import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TTSUtils } from '@/services/tts/TTSUtils';
import { NativeTTSClient } from '@/services/tts/NativeTTSClient';
import { WebSpeechClient } from '@/services/tts/WebSpeechClient';

/** A browser lists online voices beside the system's own: only a pick uses one. */

vi.unmock('@/novikku/readestServices');

vi.mock('@tauri-apps/api/core', () => ({
  invoke: async () => ({
    voices: [
      { id: 'english', name: 'English', lang: 'en-US' },
      { id: 'bokmal', name: 'Bokmal', lang: 'nb-NO' },
      { id: 'filipino', name: 'Filipino', lang: 'fil-PH' },
    ],
  }),
  addPluginListener: vi.fn(),
}));

const voice = (name: string, localService: boolean, lang = 'en-US') =>
  ({ name, voiceURI: name, lang, localService }) as SpeechSynthesisVoice;

const client = async (...voices: SpeechSynthesisVoice[]) => {
  vi.stubGlobal('speechSynthesis', { getVoices: () => voices, cancel: () => {} });
  const speech = new WebSpeechClient();
  await speech.init();
  return speech;
};

beforeEach(() => localStorage.clear());

const online = voice('Microsoft Aria Online (Natural)', false);
const local = voice('Zira', true);

describe('the web voice taken when none is remembered', () => {
  it('is one of the system, not an online one listed before it', async () => {
    expect(await (await client(online, local)).getVoiceIdFromLang('en')).toBe('Zira');
  });

  it('is none where only an online one speaks the language', async () => {
    expect(await (await client(online)).getVoiceIdFromLang('en')).toBe('');
  });

  it('is the online one the user picked', async () => {
    TTSUtils.setPreferredVoice('web-speech', 'en', online.voiceURI);
    expect(await (await client(online, local)).getVoiceIdFromLang('en')).toBe(online.voiceURI);
  });
});

describe('a passage in a language with no voice on the device', () => {
  // Spoken first, there is no voice yet to carry on with, and an utterance
  // with none lets the browser choose, which may be an online one.
  it('is given a voice of the device rather than none', async () => {
    const speech = await client(voice('Thomas en ligne', false, 'fr-FR'), local);
    expect(await speech.getVoiceIdFromLang('fr')).toBe('Zira');
  });
});

describe('a Norwegian book', () => {
  const bokmal = voice('Nora', true, 'nb-NO');

  it.each(['no', 'nn'])('tagged %s takes the nb-NO voice of the browser', async (tag) => {
    const speech = await client(local, bokmal);
    expect(await speech.getVoiceIdFromLang(tag)).toBe('Nora');
  });

  it.each(['no', 'nn'])('tagged %s takes the nb-NO voice of the phone', async (tag) => {
    const speech = new NativeTTSClient();
    expect(await speech.getVoiceIdFromLang(tag)).toBe('bokmal');
  });
});

describe('a Tagalog book', () => {
  it('takes the fil-PH voice of the browser', async () => {
    const speech = await client(local, voice('Angelo', true, 'fil-PH'));
    expect(await speech.getVoiceIdFromLang('tl')).toBe('Angelo');
  });

  it('takes the fil-PH voice of the phone', async () => {
    expect(await new NativeTTSClient().getVoiceIdFromLang('tl')).toBe('filipino');
  });
});
