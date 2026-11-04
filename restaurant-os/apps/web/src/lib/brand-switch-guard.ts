/*
 * Quem tem rascunho aberto pode segurar a troca de marca para perguntar antes.
 * Mora fora do provedor de proposito: so o menu e a aba Loja publica carregam.
 */
type Guard = (proceed: () => void) => void;

let guard: Guard | null = null;

export function setBrandSwitchGuard(next: Guard) {
  guard = next;
  return () => {
    if (guard === next) guard = null;
  };
}

export function askBrandSwitch(proceed: () => void) {
  if (guard) guard(proceed);
  else proceed();
}
