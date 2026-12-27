import type { TTSClient, TTSMessageEvent } from '@/services/tts/TTSClient';
import type { TTSController } from '@/services/tts/TTSController';
import { WebSpeechClient } from '@/services/tts/WebSpeechClient';
import type { AppService } from '@/types/system';
import { code6392to6391, isValidLang } from '@/utils/lang';
import { genSSMLRaw } from '@/utils/ssml';
import { firstLanguageTag, systemVoiceFor } from './systemVoice';

/**
 * A looked-up word in a system voice. A running Read Aloud on a system engine
 * shares that engine's speech queue, so it stops for the word and reads on
 * after it.
 */

// Loaded when first needed: both bring the app's stores with them, which the
// pronouncer must not.
const loadSessions = () => import('@/services/tts/TTSSessionManager');
const loadNativeClient = async () =>
  (await import('@/services/tts/voicePreview')).getNativeClient();

let speaking: AbortController | null = null;
// The session that was playing when a word stopped it.
let interrupted: Promise<TTSController | null> = Promise.resolve(null);

export const stopSystemWord = () => {
  speaking?.abort();
  speaking = null;
};

export const readOnAfterWord = async () => {
  const held = interrupted;
  interrupted = Promise.resolve(null);
  const controller = await held;
  // Not if it was closed, or played by hand, meanwhile.
  if (controller?.state === 'stop-paused') await controller.start();
};

const holdReading = () => {
  interrupted = interrupted.then(async (was) => {
    const { asTTSController, ttsSessionManager } = await loadSessions();
    const controller = asTTSController(ttsSessionManager.getActiveSession()?.controller);
    // An engine with its own audio clock has its own player too.
    if (!controller || controller.ttsClient.getCapabilities().mediaClock) return was;
    if (controller.state === 'playing') {
      await controller.suspend();
      return controller;
    }
    if (controller.state === 'paused') {
      await controller.stop();
      controller.state = 'stop-paused';
      // A browser's queue stays paused when it is emptied.
      await controller.ttsClient.resume();
    }
    return was;
  });
  return interrupted;
};

export const speakSystemWord = async (
  word: string,
  lang: string | string[],
  appService: AppService | null | undefined,
  emit: (status: 'playing' | 'ended' | 'error') => void,
): Promise<void> => {
  // A book's tag as written, its region kept for the voice: `eng` is `en`, and
  // `English` or `und` read as English.
  const tag = firstLanguageTag(lang).toLowerCase();
  const language = isValidLang(tag) ? code6392to6391(tag) || tag : 'en';
  const speech = new AbortController();
  speaking = speech;
  const { signal } = speech;
  // Where TTSController has a native engine; a phone's browser has none.
  const native = !!(appService?.isAndroidApp || appService?.isIOSApp || appService?.isLinuxApp);
  try {
    await holdReading();
    if (signal.aborted) return;
    // The session's native client where it has one: never shut down here.
    const nativeClient = native ? await loadNativeClient() : null;
    const client: TTSClient = nativeClient ?? new WebSpeechClient();
    if (!client.initialized) await client.init();
    const voice = await systemVoiceFor(client, language);
    if (signal.aborted) return;
    if (voice === 'missing') {
      emit('error');
      return;
    }
    let events: AsyncIterable<TTSMessageEvent>;
    if (nativeClient) {
      // With its voice named, speakMark leaves the session's voice, language and
      // highlight alone. It stops itself when aborted.
      const mark = { offset: 0, name: 'word', text: word, language };
      const wordVoice = await nativeClient.getVoiceIdFromLang(language);
      if (signal.aborted) return;
      events = nativeClient.speakMark(mark, false, signal, wordVoice);
    } else {
      client.setPrimaryLang(language);
      events = client.speak(genSSMLRaw(word), signal);
      signal.addEventListener('abort', () => void client.stop(), { once: true });
    }
    emit('playing');
    for await (const event of events) {
      if (signal.aborted) return;
      if (event.code === 'error') {
        emit('error');
        return;
      }
    }
    emit('ended');
  } catch {
    emit('error');
  } finally {
    // Over: closing the popup must not stop a queue the reading is back on.
    if (speaking === speech) speaking = null;
    // A word that was cancelled or replaced leaves this to whoever did it.
    if (!signal.aborted) await readOnAfterWord();
  }
};
