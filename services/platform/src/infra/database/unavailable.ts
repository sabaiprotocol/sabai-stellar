/**
 * PostgreSQL classes 08 (connection), 53 (no resources) and 57P (shutdown), and
 * 57014, the statement time limit.
 */
const SQL_STATES = /^(08\w{3}|53\w{3}|57P\w{2}|57014)$/;
/** The messages of `pg` for its own time limits. They have no code. */
const PG_TIMEOUTS =
  /timeout exceeded when trying to connect|Query read timeout|Connection terminated/;

/** True if the database did not answer, and the query is not the reason. */
export function isDatabaseUnavailable(error: unknown): boolean {
  for (let at = error, depth = 0; typeof at === 'object' && at !== null && depth < 5; depth++) {
    const { kind, sqlState, message, cause } = at as Record<string, unknown>;
    if (kind === 'sql_connection') return true;
    if (typeof sqlState === 'string' && SQL_STATES.test(sqlState)) return true;
    if (typeof message === 'string' && PG_TIMEOUTS.test(message)) return true;
    at = cause;
  }
  return false;
}
