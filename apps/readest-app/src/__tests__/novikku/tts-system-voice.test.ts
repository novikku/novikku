import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TTSController } from '@/services/tts/TTSController';
import type { TTSClient, TTSMessageEvent } from '@/services/tts/TTSClient';
import { TTSUtils } from '@/services/tts/TTSUtils';
import { BookTTSCacheStore } from '@/services/tts/providers/bookCacheStore';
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
  pause: vi.fn(async () => true),
  resume: vi.fn(async () => true),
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
  getAllVoices: vi.fn(async () => engines.voices),
  getVoices: vi.fn(async () => [{ id: name, name, voices: engines.voices }]),
  getCapabilities: vi.fn(() => ({ wordBoundaries: false, mediaClock: false })),
  getGranularities: vi.fn(() => ['sentence']),
  getVoiceId: vi.fn(() => ''),
  getSpeakingLang: vi.fn(() => 'en'),
  // What an audio download asks of an engine.
  providerLabel: name,
  canDownload: vi.fn(() => true),
  selectDownloadVoice: vi.fn(async () => ({ id: 'a', name: 'A', lang: 'en-US' })),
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
  vi.spyOn(BookTTSCacheStore.prototype, 'canStoreDownloads').mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

  it('is not the online one even where no system engine starts', async () => {
    engines.starts['native-tts'] = false;
    engines.starts['web-speech'] = false;
    const controller = await start(phone);
    expect(controller.ttsClient.name).toBe('web-speech');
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

  it('gives way to web speech, not the online engine, where no system engine starts', async () => {
    engines.starts['native-tts'] = false;
    engines.starts['web-speech'] = false;
    expect(await fallBackFrom(await start(phone))).toBe('web-speech');
  });
});

// Starts reading as the player does, and returns what the controller said.
const read = async (controller: TTSController, targetLang = '') => {
  const events: string[] = [];
  for (const name of ['tts-no-voice', 'tts-session-ended']) {
    controller.addEventListener(name, () => events.push(name));
  }
  controller.setLang('en');
  controller.speak('<speak xml:lang="en"><mark name="0"/>Once upon a time.</speak>', true);
  controller.setTargetLang(targetLang);
  await new Promise((resolve) => setTimeout(resolve, 20));
  return events;
};

const french = [{ id: 'f', name: 'F', lang: 'fr-FR' }];

const browserVoices = (...voices: { lang: string; localService: boolean }[]) =>
  vi.stubGlobal('speechSynthesis', {
    getVoices: () => voices.map((v, i) => ({ ...v, name: `v${i}`, voiceURI: `v${i}` })),
  });

describe('starting on a system engine', () => {
  it.each([
    ['the native engine', phone],
    ['web speech', desktop],
  ])('does not start %s without a voice for the book language', async (_, appService) => {
    engines.voices = french;
    const controller = await start(appService);
    expect(await read(controller)).toEqual(['tts-no-voice', 'tts-session-ended']);
    expect(controller.ttsClient.speak).not.toHaveBeenCalled();
  });

  it('does not start where no system engine started', async () => {
    engines.starts['web-speech'] = false;
    const controller = await start(desktop);
    expect(await read(controller)).toEqual(['tts-no-voice', 'tts-session-ended']);
    expect(controller.ttsEdgeClient.speak).not.toHaveBeenCalled();
  });

  it('does not start a native engine with no voice at all', async () => {
    engines.voices = [];
    expect(await read(await start(phone))).toContain('tts-no-voice');
  });

  it('starts when there is a voice for the language', async () => {
    const controller = await start(phone);
    expect(await read(controller)).not.toContain('tts-no-voice');
    expect(controller.ttsClient.speak).toHaveBeenCalled();
  });

  it('asks for a voice of the language it reads a translation in', async () => {
    engines.voices = french;
    const controller = await start(phone);
    expect(await read(controller, 'fr')).not.toContain('tts-no-voice');
  });

  it('starts while the web voice list has not loaded, and says so if it then fails', async () => {
    engines.voices = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const controller = await start(desktop);
    expect(await read(controller)).not.toContain('tts-no-voice');
    expect(controller.ttsClient.speak).toHaveBeenCalled();
    const events: string[] = [];
    for (const name of ['tts-no-voice', 'tts-session-ended']) {
      controller.addEventListener(name, () => events.push(name));
    }
    controller.error(new Error('synthesis-failed'));
    await vi.waitFor(() => expect(events).toContain('tts-session-ended'));
    expect(events).toEqual(['tts-no-voice', 'tts-session-ended']);
  });

  it('counts the web voices that loaded late', async () => {
    engines.voices = [];
    browserVoices({ lang: 'en_US', localService: true });
    expect(await read(await start(desktop))).not.toContain('tts-no-voice');
  });

  it('does not count a web voice that is online', async () => {
    browserVoices({ lang: 'en-US', localService: false }, { lang: 'fr-FR', localService: true });
    expect(await read(await start(desktop))).toContain('tts-no-voice');
  });

  it('counts an online web voice the user picked', async () => {
    browserVoices({ lang: 'en-US', localService: false });
    TTSUtils.setPreferredVoice('web-speech', 'en', 'v0');
    expect(await read(await start(desktop))).not.toContain('tts-no-voice');
  });

  it.each(['no', 'nn', 'nb'])('counts a Norwegian voice for a book tagged %s', async (tag) => {
    engines.voices = [{ id: 'n', name: 'N', lang: 'nb-NO' }];
    const controller = await start(phone);
    expect(await read(controller, tag)).not.toContain('tts-no-voice');
  });

  it('asks nothing of the online engine the user chose', async () => {
    engines.voices = french;
    TTSUtils.setPreferredClient('edge-tts');
    expect(await read(await start(phone))).not.toContain('tts-no-voice');
  });
});

describe('downloading audio while reading', () => {
  it('is not offered on a system voice', async () => {
    const controller = await start(phone);
    expect(controller.canDownload()).toBe(false);
    expect(controller.getTTSDownloader()).toBeNull();
  });

  it('is offered once the online voice is the one reading', async () => {
    TTSUtils.setPreferredClient('edge-tts');
    const controller = await start(phone);
    expect(controller.canDownload()).toBe(true);
    expect(controller.getTTSDownloader()).not.toBeNull();
  });
});

describe('downloading audio from the library', () => {
  const download = async () => {
    const controller = new TTSController(desktop, view);
    const outcome = await controller.initDownloads('en').then(
      (speaker) => speaker.provider,
      (error: Error) => error.message,
    );
    return { outcome, edge: vi.mocked(controller.ttsEdgeClient.init) };
  };

  it('contacts no online voice when none has been chosen', async () => {
    const { outcome, edge } = await download();
    expect(outcome).toBe('No online voice chosen');
    expect(edge).not.toHaveBeenCalled();
  });

  it('downloads with the online voice the user chose', async () => {
    TTSUtils.setPreferredClient('edge-tts', 'en');
    expect((await download()).outcome).toBe('edge-tts');
  });

  it('does not turn to the online voice when the chosen service fails to start', async () => {
    TTSUtils.setPreferredClient('custom-tts', 'en');
    const { outcome, edge } = await download();
    expect(outcome).toBe('Audio downloads unavailable');
    expect(edge).not.toHaveBeenCalled();
  });
});
