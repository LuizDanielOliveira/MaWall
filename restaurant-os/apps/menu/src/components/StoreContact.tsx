import type { Store } from '../api';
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
export function StoreContact({
  store,
  className = 'shop-btn shop-btn--ghost',
}: {
  store: Store | null;
  className?: string;
}) {
  const digits = (store?.contactPhone ?? '').replace(/\D/g, '');
  if (!store || digits.length < 8) return null;

  return (
    <a
      className={className}
      href={`tel:+${digits.length > 11 ? digits : `55${digits}`}`}
      aria-label={t.contact.callNamed(store.name)}
    >
      {t.contact.call}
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
 * O `try` nao e decorativo: `Intl` LEVANTA `RangeError` para um identificador
 * de fuso que ele nao conhece, e o valor vem de uma coluna do banco. Uma
 * confirmacao de pedido nao pode virar tela branca por causa de um fuso escrito
 * errado no cadastro — sem fuso valido, cai no do aparelho, que e o
 * comportamento de antes.
 */
export function storeTime(at: number, timezone?: string | null): string {
  const options: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
  };
  if (timezone) {
    try {
      return new Date(at).toLocaleTimeString('pt-BR', {
        ...options,
        timeZone: timezone,
      });
    } catch {
      /* fuso desconhecido: segue com o do aparelho */
    }
  }
  return new Date(at).toLocaleTimeString('pt-BR', options);
}
