import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TTSController } from '@/services/tts/TTSController';
import type { TTSClient, TTSMessageEvent } from '@/services/tts/TTSClient';
import { TTSUtils } from '@/services/tts/TTSUtils';
import type { AppService } from '@/types/system';
import type { FoliateView } from '@/types/view';

/**
 * As shipped, Read Aloud takes a system voice unless the user has chosen an
 * online one, which gets the book's text.
 */

// The switch as shipped, unless a test turns it the other way.
const readest = vi.hoisted(() => ({ onlineByDefault: false }));
vi.mock('@/novikku/readestServices', async (importOriginal) => {
  const shipped = await importOriginal<typeof import('@/novikku/readestServices')>();
  return {
    ...shipped,
    get ONLINE_VOICE_BY_DEFAULT() {
      return readest.onlineByDefault || shipped.ONLINE_VOICE_BY_DEFAULT;
    },
  };
});

// What each fake engine does when a controller is built over it.
const engines = vi.hoisted(() => ({
  starts: { 'edge-tts': true, 'native-tts': true, 'web-speech': true } as Record<string, boolean>,
  voices: [] as { id: string; name: string; lang: string }[],
}));

const fakeClient = (name: string) => ({
  name,
  initialized: false,
  init: vi.fn(async function (this: { initialized: boolean }) {
    this.initialized = !!engines.starts[name];
    return this.initialized;
  }),
  shutdown: vi.fn(async () => {}),
  speak: vi.fn(async function* (): AsyncGenerator<TTSMessageEvent> {
    yield { code: 'end' };
  }),
  stop: vi.fn(async () => {}),
  setPrimaryLang: vi.fn(),
  setRate: vi.fn(async () => {}),
  setVoice: vi.fn(async () => {}),
  getAllVoices: vi.fn(async () => []),
  getVoices: vi.fn(async () => [{ id: name, name, voices: engines.voices }]),
  getCapabilities: vi.fn(() => ({ wordBoundaries: false, mediaClock: false })),
  getGranularities: vi.fn(() => ['sentence']),
  getVoiceId: vi.fn(() => ''),
  getSpeakingLang: vi.fn(() => 'en'),
});

vi.mock('@/services/tts/EdgeTTSClient', () => ({
  DEFAULT_SENTENCE_GAP_SEC: 0.15,
  EdgeTTSClient: vi.fn().mockImplementation(function (this: object) {
    Object.assign(this, fakeClient('edge-tts'));
  }),
}));
vi.mock('@/services/tts/NativeTTSClient', () => ({
  NativeTTSClient: vi.fn().mockImplementation(function (this: object) {
    Object.assign(this, fakeClient('native-tts'));
  }),
}));
vi.mock('@/services/tts/WebSpeechClient', () => ({
  WebSpeechClient: vi.fn().mockImplementation(function (this: object) {
    Object.assign(this, fakeClient('web-speech'));
  }),
}));

vi.mock('foliate-js/tts.js', () => ({
  TTS: vi.fn().mockImplementation(function (this: object) {
    Object.assign(this, { doc: null, getLastRange: vi.fn(), setMark: vi.fn() });
  }),
}));
vi.mock('foliate-js/text-walker.js', () => ({ textWalker: vi.fn() }));

const doc = document.implementation.createHTMLDocument();
const view = {
  renderer: { primaryIndex: 0, getContents: () => [{ doc, index: 0 }] },
  book: { sections: [{ createDocument: async () => doc }] },
  language: {},
  tts: null,
} as unknown as FoliateView;
const phone = { isAndroidApp: true } as unknown as AppService;
const desktop = {} as unknown as AppService;

const start = async (appService: AppService) => {
  const controller = new TTSController(appService, view);
  await controller.init();
  return controller;
};

const speakOnce = async (controller: TTSController) => {
  controller.speak('<speak xml:lang="en"><mark name="0"/>Once upon a time.</speak>', true);
  await vi.waitFor(() => expect(controller.ttsClient.speak).toHaveBeenCalled());
};

beforeEach(() => {
  localStorage.clear();
  readest.onlineByDefault = false;
  engines.starts = { 'edge-tts': true, 'native-tts': true, 'web-speech': true };
  engines.voices = [{ id: 'a', name: 'A', lang: 'en-US' }];
});

describe('the engine Read Aloud starts on', () => {
  it('is the native system one when nothing has been chosen', async () => {
    const controller = await start(phone);
    expect(controller.ttsClient.name).toBe('native-tts');
    await speakOnce(controller);
    expect(controller.ttsEdgeClient.speak).not.toHaveBeenCalled();
  });

  it('is web speech where there is no native engine', async () => {
    const controller = await start(desktop);
    expect(controller.ttsClient.name).toBe('web-speech');
    await speakOnce(controller);
    expect(controller.ttsEdgeClient.speak).not.toHaveBeenCalled();
  });

  it('is web speech where the native engine does not start', async () => {
    engines.starts['native-tts'] = false;
    expect((await start(phone)).ttsClient.name).toBe('web-speech');
  });

  it('is the first in Readest order with the switch the other way', async () => {
    readest.onlineByDefault = true;
    expect((await start(phone)).ttsClient.name).toBe('edge-tts');
  });

  it('is the online engine the user chose', async () => {
    TTSUtils.setPreferredClient('edge-tts');
    expect((await start(phone)).ttsClient.name).toBe('edge-tts');
  });

  it('is the online engine chosen as the voice of the book language', async () => {
    TTSUtils.setDefaultVoice('edge-tts', 'zh', 'zh-CN-XiaoxiaoNeural');
    const controller = await start(phone);
    await controller.setLang('zh');
    expect(controller.ttsClient.name).toBe('edge-tts');
  });

  it('is the online engine where no system engine starts', async () => {
    engines.starts['native-tts'] = false;
    engines.starts['web-speech'] = false;
    const controller = await start(phone);
    expect(controller.ttsClient.name).toBe('edge-tts');
    await speakOnce(controller);
  });
});

describe('a chosen engine with no voice for the book language', () => {
  const fallBackFrom = async (controller: TTSController) => {
    controller.ttsClient = controller.ttsCustomClient as TTSClient;
    await controller.setLang('en');
    return controller.ttsClient.name;
  };

  it('gives way to a system engine', async () => {
    expect(await fallBackFrom(await start(phone))).toBe('native-tts');
    expect(await fallBackFrom(await start(desktop))).toBe('web-speech');
  });

  it('gives way to the online engine only where there is no system one', async () => {
    engines.starts['native-tts'] = false;
    engines.starts['web-speech'] = false;
    expect(await fallBackFrom(await start(phone))).toBe('edge-tts');
  });
});

describe('a system engine that fails', () => {
  const fail = async (controller: TTSController) => {
    const missing = vi.fn();
    const ended = vi.fn();
    controller.addEventListener('tts-no-voice', missing);
    controller.addEventListener('tts-session-ended', ended);
    await controller.setLang('en');
    controller.error('Voice not found: ');
    await vi.waitFor(() => expect(ended).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    return missing;
  };

  it('says so when it has no voice for the book language', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    engines.voices = [];
    expect(await fail(await start(phone))).toHaveBeenCalledTimes(1);
  });

  it('says nothing of voices when it has one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await fail(await start(phone))).not.toHaveBeenCalled();
  });
});
