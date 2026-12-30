/**
 * Cuts each URL in a text to its scheme and host. An RPC provider can put its
 * key in the path or the query, and a database URL holds a password. The
 * `file://` paths of a stack stay.
 */
export function redactUrls(text: string): string {
  // The user and the password first. A password can have any character.
  const withoutUser = text.replace(/:\/\/\S*@/g, '://');
  return withoutUser.replace(/\b(?!file:)[a-z][a-z\d+.-]*:\/\/[^\s'"<>)\]]+/gi, (raw) => {
    if (!URL.canParse(raw)) return '<url>';
    const { protocol, host } = new URL(raw);
    return `${protocol}//${host}`;
  });
}

/** The message of anything that was thrown, without private parts of a URL. */
export function errorText(error: unknown): string {
  const message =
    typeof error === 'object' && error !== null && 'message' in error ? error.message : error;
  return redactUrls(String(message));
}
