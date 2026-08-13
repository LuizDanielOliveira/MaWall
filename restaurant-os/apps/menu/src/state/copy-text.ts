export type CopyEnvironment = {
  clipboard?: { writeText(value: string): Promise<void> };
  fallback?: (value: string) => boolean;
};

function browserFallback(value: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const field = document.createElement('textarea');
  const active = document.activeElement as HTMLElement | null;
  field.value = value;
  field.readOnly = true;
  field.setAttribute('aria-hidden', 'true');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } finally {
    field.remove();
    active?.focus?.({ preventScroll: true });
  }
  return copied;
}

/** Clipboard moderno primeiro; fallback explicito e resultado verificavel. */
export async function copyText(
  value: string,
  environment: CopyEnvironment = {
    clipboard: typeof navigator === 'undefined' ? undefined : navigator.clipboard,
    fallback: browserFallback,
  },
): Promise<boolean> {
  try {
    if (environment.clipboard) {
      await environment.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Permissao negada ainda pode permitir o comando legado iniciado pelo toque.
  }
  try {
    return environment.fallback?.(value) ?? false;
  } catch {
    return false;
  }
}
