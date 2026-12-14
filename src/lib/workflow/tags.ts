// Tags remain editorial metadata. They are never appended to a channel caption.
export function tagsOf(...values: unknown[]): string[] {
  const tags = new Map<string, string>();
  for (const value of values.flat()) {
    if (typeof value !== "string") continue;
    for (const token of value.split(/[,،\n]/)) {
      const tag = token.trim().replace(/^#+/, "").trim().normalize("NFC").slice(0, 48);
      if (tag && !tags.has(tag)) tags.set(tag, tag);
      if (tags.size === 24) return [...tags.values()];
    }
  }
  return [...tags.values()];
}

export function tagged<T extends Record<string, unknown>>(input: T, config: Record<string, unknown>, pass: boolean) {
  const added = pass ? config.passTags : config.failTags;
  return added ? { ...input, tags: tagsOf(input.tags, added) } : input;
}
