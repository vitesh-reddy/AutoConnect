/** Makes user input safe to use as literal text inside a regular expression. MongoDB refuses null characters there. */
export function escapeRegex(value) {
  return String(value)
    .replaceAll('\0', '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
