/**
 * Cuts each URL in a text to its scheme and host. An RPC provider can put its
 * key in the path or the query, and a database URL holds a password. The
 * `file://` paths of a stack stay.
 */
export function redactUrls(text: string): string {
  // First the user and the password of a database. The password can have any character.
  const withoutUser = text.replace(/\b(postgres(?:ql)?:\/\/)\S*@/gi, '$1');
  return withoutUser.replace(/(?<![a-z\d+.-])([a-z\d+.-]+):\/\/[^\s'"<>]+/gi, (raw, scheme) => {
    if (scheme.toLowerCase() === 'file') return raw;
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
