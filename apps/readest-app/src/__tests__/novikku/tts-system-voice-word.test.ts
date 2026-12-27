// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TTSUtils } from '@/services/tts/TTSUtils';
import { cancelWordPronounce, pronounceWord } from '@/services/tts/wordPronouncer';
import { parseSSMLMarks } from '@/utils/ssml';

/**
 * A looked-up word is sent to the online voice only if the user chose it, and
 * speaking it with a system voice does not break a running Read Aloud.
 */

vi.unmock('@/novikku/readestServices');

const h = vi.hoisted(() => {
  // What the engines, shared by the word and the reading, were asked to do.
  const log: string[] = [];
  const speech = { starts: true, hang: false, lang: '', ssml: '', markLang: '', markVoice: '' };
  const client = (name: string) => ({
    name,
    initialized: false,
    init: async function (this: { initialized: boolean }) {
      if (name === 'native-broken') throw new Error('plugin not found');
      this.initialized = speech.starts;
      return this.initialized;
    },
    setPrimaryLang: (lang: string) => void (speech.lang = lang),
    getVoiceIdFromLang: async (lang: string) => `${lang}-voice`,
    getAllVoices: async () =>
      ['en-US', 'zh-CN', 'pt-PT'].map((lang) => ({ id: lang, name: lang, lang })),
    getVoices: async () => [],
    stop: async () => void log.push(`${name} stop`),
    shutdown: async () => void log.push(`${name} shutdown`),
    speak: async function* (ssml: string, signal: AbortSignal) {
      speech.ssml = ssml;
      log.push(`${name} says the word`);
      if (speech.hang) await new Promise((resolve) => signal.addEventListener('abort', resolve));
      yield { code: 'end' };
    },
    speakMark: async function* (
      mark: { language: string },
      _preload: boolean,
      signal: AbortSignal,
      voice?: string,
    ) {
      speech.markLang = mark.language;
      speech.markVoice = voice ?? '';
      log.push(`${name} says the word`);
      if (speech.hang) await new Promise((resolve) => signal.addEventListener('abort', resolve));
      yield { code: 'end' };
    },
  });
  return {
    log,
    speech,
    client,
    native: 'native-tts',
    online: vi.fn(async () => ({ data: new ArrayBuffer(8), boundaries: [] })),
    session: null as null | { controller: unknown },
    sessionNative: null as unknown,
  };
});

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
vi.mock('@/services/tts/WebSpeechClient', () => ({
  WebSpeechClient: class {
    constructor() {
      Object.assign(this, h.client('web-speech'));
    }
  },
}));
vi.mock('@/services/tts/NativeTTSClient', () => ({
  NativeTTSClient: class {
    constructor() {
      Object.assign(this, h.client(h.native));
    }
  },
}));
vi.mock('@/services/tts/voicePreview', () => ({ getNativeClient: () => h.sessionNative }));
vi.mock('@/services/tts/TTSSessionManager', () => ({
  asTTSController: (source: unknown) => source,
  ttsSessionManager: { getActiveSession: () => h.session },
}));

// A reading session on a system engine, whose speech queue the word shares.
const reading = (state: 'playing' | 'paused') => {
  const controller = {
    state: state as string,
    ttsLang: 'en',
    ttsClient: {
      getCapabilities: () => ({ mediaClock: false }),
      resume: async () => void h.log.push('speech queue unpaused'),
    },
    suspend: async () => {
      h.log.push('reading stops');
      controller.state = 'stop-paused';
    },
    stop: async () => {
      h.log.push('reading stops');
      controller.state = 'stopped';
    },
    start: async () => {
      h.log.push('reading starts');
      controller.state = 'playing';
    },
  };
  h.session = { controller };
  return controller;
};

const phoneApp = { isMobile: true, isAndroidApp: true } as never;
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

beforeEach(() => {
  cancelWordPronounce();
  localStorage.clear();
  vi.clearAllMocks();
  h.log.length = 0;
  h.speech.starts = true;
  h.speech.hang = false;
  h.native = 'native-tts';
  h.session = null;
  h.sessionNative = h.client('native-tts');
  vi.stubGlobal('AudioContext', vi.fn());
});

describe('pronouncing a looked-up word', () => {
  it.each([
    ['desktop', {}, 'web-speech'],
    ['the phone app', { appService: phoneApp }, 'native-tts'],
    // A browser on a phone has no native engine, whatever the screen says.
    ['a phone browser', { appService: { isMobile: true } as never }, 'web-speech'],
  ])('uses the system voice on %s when nothing has been chosen', async (_, options, engine) => {
    if (engine === 'web-speech') h.native = 'native-broken';
    await pronounceWord('hello', 'en', options);
    expect(h.log).toContain(`${engine} says the word`);
    expect(h.online).not.toHaveBeenCalled();
  });

  it('uses the online voice once the user has chosen it', async () => {
    TTSUtils.setPreferredClient('edge-tts', 'en');
    await pronounceWord('hello', 'en', {});
    expect(h.online).toHaveBeenCalledTimes(1);
  });

  it('does not use the online voice even where no system engine starts', async () => {
    h.speech.starts = false;
    const onStatus = vi.fn();
    await pronounceWord('hello', 'en', {}, onStatus);
    expect(h.online).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenLastCalledWith('error');
  });
});

describe('a word looked up during Read Aloud', () => {
  it.each([
    ['on desktop', {}, 'web-speech'],
    ['on a phone', { appService: phoneApp }, 'native-tts'],
  ])('stops the reading %s, and reads on after the word', async (_, options, engine) => {
    const controller = reading('playing');
    await pronounceWord('hello', 'en', options);
    await flush();
    expect(h.log).toEqual(['reading stops', `${engine} says the word`, 'reading starts']);
    expect(controller.state).toBe('playing');
  });

  it('leaves a paused reading paused, with the speech queue free', async () => {
    const controller = reading('paused');
    await pronounceWord('hello', 'en', {});
    await flush();
    expect(h.log).toEqual(['reading stops', 'speech queue unpaused', 'web-speech says the word']);
    expect(controller.state).toBe('stop-paused');
  });

  it.each([
    ['desktop', {}, 'web-speech'],
    ['a phone', { appService: phoneApp }, 'native-tts'],
  ])('reads on when the popup closes mid-word, on %s', async (_, options, engine) => {
    reading('playing');
    h.speech.hang = true;
    void pronounceWord('hello', 'en', options);
    await flush();
    cancelWordPronounce();
    await flush();
    const after = h.log.slice(h.log.indexOf(`${engine} says the word`) + 1);
    // Nothing stops the queue again once the reading is back on it.
    expect(after.at(-1)).toBe('reading starts');
  });

  it('reads on only after the last of two words', async () => {
    reading('playing');
    h.speech.hang = true;
    void pronounceWord('hello', 'en', {});
    await flush();
    h.speech.hang = false;
    await pronounceWord('world', 'en', {});
    await flush();
    expect(h.log.filter((entry) => entry === 'reading starts')).toHaveLength(1);
    expect(h.log.at(-1)).toBe('reading starts');
  });

  // The popup is closed after the word far more often than during it, and a
  // browser's stop empties the queue the reading is back on.
  it('leaves the reading alone when the popup closes after the word', async () => {
    reading('playing');
    await pronounceWord('hello', 'en', {});
    await flush();
    cancelWordPronounce();
    await flush();
    expect(h.log).toEqual(['reading stops', 'web-speech says the word', 'reading starts']);
  });

  it('leaves the reading alone when a second word follows the first', async () => {
    reading('playing');
    await pronounceWord('hello', 'en', {});
    await flush();
    await pronounceWord('world', 'en', {});
    await flush();
    const one = ['reading stops', 'web-speech says the word', 'reading starts'];
    expect(h.log).toEqual([...one, ...one]);
  });

  it('leaves the reading alone after pause, word, Play and close', async () => {
    const controller = reading('paused');
    await pronounceWord('hello', 'en', {});
    await flush();
    await controller.start();
    cancelWordPronounce();
    await flush();
    expect(h.log.at(-1)).toBe('reading starts');
  });

  it('gives the phone the voice for the word alone', async () => {
    await pronounceWord('hello', 'en', { appService: phoneApp });
    expect(h.speech.markVoice).toBe('en-voice');
  });
});

describe('the language of a looked-up word', () => {
  // As books declare it. A book that names none is read with an English voice,
  // as the rest of the app takes it. The region picks the voice.
  it.each([
    ['eng', 'en'],
    ['und', 'en'],
    ['English', 'en'],
    ['eng-GB', 'en-gb'],
    ['en-GB', 'en-gb'],
    ['zh-TW', 'zh-tw'],
    ['pt-BR', 'pt-br'],
  ])('speaks a book tagged %s as %s', async (tag, language) => {
    const onStatus = vi.fn();
    await pronounceWord('hello', tag, {}, onStatus);
    expect(onStatus).toHaveBeenLastCalledWith('ended');
    expect(h.speech.lang).toBe(language);
    await pronounceWord('hello', tag, { appService: phoneApp });
    expect(h.speech.markLang).toBe(language);
    expect(h.speech.markVoice).toBe(`${language}-voice`);
  });

  // A browser is given the region, and the client's own reading of the word's
  // SSML drops it again.
  it('loses the region on web speech', async () => {
    await pronounceWord('hello', 'en-GB', {});
    expect(parseSSMLMarks(h.speech.ssml, h.speech.lang).marks[0]?.language).toBe('en');
  });

  // A book can declare several languages, and the popup passes them as they are.
  it.each([
    [['en', 'fr'], 'en'],
    [['zh-TW', 'en'], 'zh-tw'],
    [[], 'en'],
  ])('speaks a book tagged %j with its first language', async (tags, language) => {
    const onStatus = vi.fn();
    const lang = tags as unknown as string;
    await expect(pronounceWord('hello', lang, {}, onStatus)).resolves.toBeUndefined();
    expect(onStatus).toHaveBeenLastCalledWith('ended');
    expect(h.speech.lang).toBe(language);
    expect(h.online).not.toHaveBeenCalled();
  });
});
