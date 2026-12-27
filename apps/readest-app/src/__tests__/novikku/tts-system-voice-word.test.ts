// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TTSUtils } from '@/services/tts/TTSUtils';
import { pronounceWord } from '@/services/tts/wordPronouncer';

/** A looked-up word is sent to the online voice only if the user chose it. */

vi.unmock('@/novikku/readestServices');

const h = vi.hoisted(() => ({
  online: vi.fn(async () => ({ data: new ArrayBuffer(8), boundaries: [] })),
  system: vi.fn(),
  systemStarts: true,
}));

vi.mock('@/libs/edgeTTS', () => ({
  EdgeSpeechTTS: class {
    static voices = [{ name: 'Aria', id: 'en-US-AriaNeural', lang: 'en-US' }];
    createAudioData = h.online;
  },
}));
vi.mock('@/services/tts/WebAudioPlayer', () => ({
  createAudioContext: vi.fn(),
  WebAudioPlayer: class {
    abortSession = vi.fn();
    decode = vi.fn(async () => ({}));
    startSession = vi.fn(() => 1);
    scheduleChunk = vi.fn();
    endSession = vi.fn();
  },
}));
const fakeSystemClient = vi.hoisted(
  () =>
    class {
      initialized = false;
      init = async () => (this.initialized = h.systemStarts);
      setPrimaryLang = vi.fn();
      speak = async function* () {
        h.system();
        yield { code: 'end' };
      };
      shutdown = async () => {};
    },
);
vi.mock('@/services/tts/WebSpeechClient', () => ({ WebSpeechClient: fakeSystemClient }));
vi.mock('@/services/tts/NativeTTSClient', () => ({ NativeTTSClient: fakeSystemClient }));

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  h.systemStarts = true;
  vi.stubGlobal('AudioContext', vi.fn());
});

describe('pronouncing a looked-up word', () => {
  it.each([
    ['desktop', false],
    ['a phone', true],
  ])('uses the system voice on %s when nothing has been chosen', async (_, isMobile) => {
    await pronounceWord('hello', 'en', { appService: { isMobile } as never });
    expect(h.online).not.toHaveBeenCalled();
    expect(h.system).toHaveBeenCalledTimes(1);
  });

  it('uses the online voice once the user has chosen it', async () => {
    TTSUtils.setPreferredClient('edge-tts', 'en');
    await pronounceWord('hello', 'en', {});
    expect(h.online).toHaveBeenCalledTimes(1);
    expect(h.system).not.toHaveBeenCalled();
  });

  it('uses the online voice where no system engine starts', async () => {
    h.systemStarts = false;
    await pronounceWord('hello', 'en', {});
    expect(h.online).toHaveBeenCalledTimes(1);
  });
});
