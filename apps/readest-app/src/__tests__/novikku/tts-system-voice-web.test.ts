import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TTSUtils } from '@/services/tts/TTSUtils';
import { WebSpeechClient } from '@/services/tts/WebSpeechClient';

/** A browser lists online voices beside the system's own: only a pick uses one. */

vi.unmock('@/novikku/readestServices');

const voice = (name: string, localService: boolean) =>
  ({ name, voiceURI: name, lang: 'en-US', localService }) as SpeechSynthesisVoice;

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
