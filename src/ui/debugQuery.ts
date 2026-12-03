export function debugEnabledFromSearch(search: string): boolean {
  const query = search.startsWith('?') ? search.slice(1) : search;
  return new URLSearchParams(query).get('debug') === '1';
}

/** The sim probe is published for `?debug=1` or an explicit test flag. */
export function simProbeEnabled(search: string, testFlag: unknown): boolean {
  return testFlag === true || debugEnabledFromSearch(search);
}
