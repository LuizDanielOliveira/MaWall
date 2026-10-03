import { formatDateTime } from '@restaurant-os/money-core';
import type { Store } from '../api';
import { Icon, type IconName } from './Icon';
import { t } from '../strings';

/**
 * O CAMINHO PARA FALAR COM A LOJA.
 *
 * Quatro frases do app mandavam o cliente "falar com o restaurante" sem dar
 * como: o cardapio vazio, o pedido recusado, o pedido acima do teto e o link
 * que nao existe mais. Todas em momentos em que o pedido ja nao anda sozinho —
 * ou seja, exatamente onde um beco sem saida custa a venda inteira.
 *
 * Renderiza NADA quando a filial nao publicou telefone. E a regra que faz esta
 * frente degradar limpo contra uma API antiga: sem o campo, a tela volta a ser
 * a de antes, em vez de mostrar um botao que nao liga para lugar nenhum.
 *
 * `tel:` com so os digitos: o discador do celular nao entende parentese nem
 * traco, e no desktop o navegador oferece o app de chamada ou ignora — nos dois
 * casos e melhor que um numero que o cliente tem de copiar a mao.
 */
/**
 * A filial publicou um telefone DISCÁVEL?
 *
 * Exportado porque quem decide a ação primária da tela de acompanhamento
 * (`primaryActionFor`) precisa saber disto ANTES de renderizar — e o comentário
 * dele diz, com todas as letras, que adivinhar aqui produziria destaque para um
 * botão que não existe, deixando a tela com zero ações. Duplicar a regra dos 8
 * dígitos seria criar duas respostas para a mesma pergunta, e a errada só
 * apareceria na filial sem telefone.
 */
export function hasPublishedPhone(store: Store | null): boolean {
  return (store?.contactPhone ?? '').replace(/\D/g, '').length >= 8;
}

export function StoreContact({
  store,
  className = 'shop-btn shop-btn--ghost',
  icon,
  label,
}: {
  store: Store | null;
  className?: string;
  /**
   * Opt-in: so o CTA do rodape da Tela 03 leva o balao. Os outros quatro
   * usos sao saidas de erro, onde um desenho de conversa alegre destoaria.
   */
  icon?: IconName;
  /** O texto visivel quando a saida e especificamente LIGAR (ex.: ao lado do WhatsApp). */
  label?: string;
}) {
  if (!store || !hasPublishedPhone(store)) return null;
  const digits = (store.contactPhone ?? '').replace(/\D/g, '');

  // SEM `aria-label` (revisao de UX da R1, m3; WCAG 2.5.3): o nome
  // acessivel era "Ligar para <loja>" e o texto visivel outro — quem comanda
  // por voz dizia o que via e nada acontecia. O nome agora e o proprio texto.
  return (
    <a
      className={className}
      href={`tel:+${digits.length > 11 ? digits : `55${digits}`}`}
    >
      {icon ? <Icon name={icon} /> : null}
      {label ?? t.contact.call}
    </a>
  );
}

/**
 * A hora no fuso da FILIAL, e nao no do aparelho.
 *
 * Quem pede viajando — ou com o relogio do celular em outro fuso — via um
 * horario que nunca existiu na cozinha. O `timezone` era resolvido no servidor
 * e descartado antes de chegar aqui; agora ele viaja no cabecalho da loja.
 *
 * Locale e fuso são obrigatórios no contrato público e validados na borda. A
 * UI nunca cai no locale ou no relógio do aparelho silenciosamente.
 */
export function storeTime(
  at: number,
  store: Pick<Store, 'locale' | 'timezone'>,
): string {
  return formatDateTime(
    new Date(at),
    { locale: store.locale, timeZone: store.timezone },
    { hour: '2-digit', minute: '2-digit' },
  );
}
