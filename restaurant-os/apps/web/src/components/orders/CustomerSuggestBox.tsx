import { UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { OrderCustomerSuggestion } from "../../lib/api";
import { useCustomerSuggestions } from "./use-customer-suggestions";

/**
 * CLIENTE SALVO NO PEDIDO DO PAINEL (06/11/2026).
 *
 * O pedido lancado em Pedidos e na Entrega guarda o cliente (nome, telefone e,
 * na entrega, o ultimo endereco confirmado). Aqui o modal acha esse cliente
 * enquanto o operador digita o nome ou o telefone: um toque preenche tudo.
 *
 * A busca e a de quem LANCA pedido (`GET /orders/customer-suggestions`, com
 * `order.create`), nao a da tela de Clientes. Sem permissao ou sem rede a lista
 * simplesmente nao aparece: sugestao nunca bloqueia o pedido.
 */
function CustomerSuggestList({
  items,
  onPick,
}: {
  items: OrderCustomerSuggestion[];
  onPick: (customer: OrderCustomerSuggestion) => void;
}) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <div
      className="customer-suggest-list ndl-full"
      role="listbox"
      aria-label={t("orders.customerSuggest.aria")}
    >
      {items.map((customer) => (
        <button
          key={customer.id}
          type="button"
          role="option"
          aria-selected="false"
          onClick={() => onPick(customer)}
        >
          <strong>
            <UserRound size={12} aria-hidden="true" /> {customer.name}
          </strong>
          <span>
            {[customer.phone, customer.lastDelivery?.label]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * A caixa inteira (busca + lista), carregada SOB DEMANDA pelos dois modais: a
 * rota de entregas mora a centimos do teto de bytes, e a sugestao so precisa
 * existir depois que o operador comeca a digitar.
 */
export default function CustomerSuggestBox({
  token,
  term,
  onPick,
}: {
  token: string;
  term: string;
  onPick: (customer: OrderCustomerSuggestion) => void;
}) {
  const items = useCustomerSuggestions(token, term);
  return <CustomerSuggestList items={items} onPick={onPick} />;
}
