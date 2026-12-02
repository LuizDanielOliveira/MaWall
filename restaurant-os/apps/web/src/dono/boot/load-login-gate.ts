/**
 * Carregador do `React.lazy` do portao de login. O portao, a tela de entrada
 * do painel e o i18next do painel (com a parte `authV5`) descem JUNTOS, so
 * quando a sessao acabou de verdade; o texto chega antes do primeiro render,
 * entao a tela nunca pinta chave crua. Nada disso fica no pacote de entrada.
 */
import type { ComponentType } from "react";

export async function loadLoginGate(): Promise<{ default: ComponentType }> {
  const [gate, i18n] = await Promise.all([import("./LoginGate"), import("../../i18n")]);
  await i18n.initI18n();
  await i18n.ensureLocalePart("authV5");
  return { default: gate.default };
}
