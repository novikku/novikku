/**
 * The default settings, whole: what a restored value is measured against. The
 * loader adds device-dependent values on top, which change no value's type.
 */
import {
  DEFAULT_ANNOTATOR_CONFIG,
  DEFAULT_BOOK_FONT,
  DEFAULT_BOOK_LANGUAGE,
  DEFAULT_BOOK_LAYOUT,
  DEFAULT_BOOK_STYLE,
  DEFAULT_READSETTINGS,
  DEFAULT_SCREEN_CONFIG,
  DEFAULT_SYSTEM_SETTINGS,
  DEFAULT_TRANSLATOR_CONFIG,
  DEFAULT_TTS_CONFIG,
  DEFAULT_VIEW_CONFIG,
  DEFAULT_VIEW_SETTINGS_CONFIG,
  DEFAULT_WORD_LENS_CONFIG,
} from '@/services/constants';

export const defaultViewSettings = (): Record<string, unknown> => ({
  ...DEFAULT_BOOK_LAYOUT,
  ...DEFAULT_BOOK_STYLE,
  ...DEFAULT_BOOK_FONT,
  ...DEFAULT_BOOK_LANGUAGE,
  ...DEFAULT_VIEW_CONFIG,
  ...DEFAULT_TTS_CONFIG,
  ...DEFAULT_SCREEN_CONFIG,
  ...DEFAULT_ANNOTATOR_CONFIG,
  ...DEFAULT_WORD_LENS_CONFIG,
  ...DEFAULT_VIEW_SETTINGS_CONFIG,
  ...DEFAULT_TRANSLATOR_CONFIG,
});

export const defaultSettings = (): Record<string, unknown> => ({
  ...DEFAULT_SYSTEM_SETTINGS,
  globalReadSettings: DEFAULT_READSETTINGS,
  globalViewSettings: defaultViewSettings(),
});
