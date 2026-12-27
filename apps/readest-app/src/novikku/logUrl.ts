/**
 * An address as it may be logged: scheme, host and path. A link from outside can
 * carry a sign-in answer, in its query or its fragment or as a login before the host.
 */
export const logUrl = (url: string): string => {
  // `C:\\book.epub` parses as an address too. A file path is logged as it is.
  if (/^[a-z][a-z\d+.-]+:/i.test(url)) {
    try {
      const { protocol, host, pathname } = new URL(url);
      // `scheme:text`: the text can be anything.
      if (!pathname.startsWith('/') && !host) return protocol;
      const slashes = url.startsWith('//', protocol.length) ? '//' : '';
      return `${protocol}${slashes}${host}${pathname}`;
    } catch {
      return url.slice(0, url.indexOf(':') + 1);
    }
  }
  return url.replace(/[?#].*$/s, '');
};
