/** The two replacements are slow on a very long text. A stack is much shorter. */
const MAX_TEXT = 10_000;

/**
 * Cuts each URL in a text to its scheme and host. An RPC provider can put its
 * key in the path or the query, and a database URL holds a password. The
 * `file://` paths of a stack stay. A URL can come from JSON, with `\/` for `/`.
 */
export function redactUrls(input: string): string {
  const text = input.length > MAX_TEXT ? `${input.slice(0, MAX_TEXT)}...` : input;
  // First the user and the password of a database. The password can have any character.
  const withoutUser = text.replace(/\b(postgres(?:ql)?:)(?:\\?\/){2}\S*@/gi, '$1//');
  return withoutUser.replace(
    /(?<![a-z\d+.-])([a-z\d+.-]+):(?:\\?\/){2}([^\s'"<>]+)/gi,
    (raw, scheme, rest) => {
      if (scheme.toLowerCase() === 'file') return `${scheme}://${redactUrls(rest)}`;
      const url = raw.replaceAll('\\', '');
      if (!URL.canParse(url)) return '<url>';
      const { protocol, host } = new URL(url);
      return `${protocol}//${host}`;
    },
  );
}

/** The message of anything that was thrown, without private parts of a URL. */
export function errorText(error: unknown): string {
  const message =
    typeof error === 'object' && error !== null && 'message' in error ? error.message : error;
  return redactUrls(String(message));
}
