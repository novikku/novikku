/** Stops before a request, with the login of `server`, to an address on another one. */
export const assertSameOrigin = (address: string, server: string): void => {
  if (new URL(address).origin !== new URL(server).origin) {
    throw new Error('The server named an address outside itself');
  }
};
