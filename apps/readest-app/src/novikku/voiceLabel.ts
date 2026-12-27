import { stubNvkTranslation as _nvk } from '@/novikku/i18nStub';

/** Stands for "Please log in": Novikku has no account to log in to. */
export const VOICE_UNAVAILABLE = _nvk('This voice is not available here. Choose another voice.');

export const NO_SYSTEM_VOICE = _nvk(
  "This device has no voice for this book's language. Choose another voice in Settings > TTS.",
);

export const CHOOSE_ONLINE_VOICE = _nvk(
  'Offline audio uses an online voice. Choose one in Settings > TTS first.',
);
