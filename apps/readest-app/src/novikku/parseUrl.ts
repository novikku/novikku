/** `URL.parse`, which the oldest web views we run in do not have. */
export const parseUrl = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};
