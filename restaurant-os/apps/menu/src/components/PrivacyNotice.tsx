import type { ReactNode } from 'react';
import { PRIVACY_NOTICE_VERSION, type ControllerIdentity } from '../privacy-notice';
import { privacyNoticeSections, type NoticeRich } from '../privacy-notice-text';
import { Icon } from './Icon';
import '../shop-privacy-notice.css';
import '../shop-checkout-privacy.css';

/**
 * O AVISO DE PRIVACIDADE, UM SO DESENHO EM TODA A LOJA (02/10/2026).
 *
 * Ate a versao 2026-09-02 cada tela desenhava a sua lista (`<ul>` na conta e
 * na entrada, `<p>` na mesa, lista de dicas no fechamento) com as mesmas cinco
 * frases. O texto novo tem titulos e listas aninhadas, e sete copias do mesmo
 * markup seriam sete lugares para um deles ficar com o texto velho. Agora as
 * sete telas montam ESTE componente dentro da folha delas.
 *
 * A versao fecha o aviso e e a mesma constante que viaja no pedido e no
 * cadastro — o aceite gravado aponta para exatamente este texto.
 */
function Rich({ rich }: { rich: NoticeRich }) {
  return <>{rich.map((segment, index) => typeof segment === 'string'
    ? segment.split('*').map((part, inner) => inner % 2 ? <strong key={`${index}:${inner}`}>{part}</strong> : part)
    : segment[2] ? <a key={index} href={segment[2]}><strong>{segment[0]}</strong></a> : segment[1] ? <strong key={index}>{segment[0]}</strong> : segment[0])}</>;
}

/** `children`: o que vale NESTE aparelho (o fechamento), antes da versao. */
export function PrivacyNotice({ controller, children }: { controller: ControllerIdentity; children?: ReactNode }) {
  return <div className="shop-privacy">
    {privacyNoticeSections(controller).map((section) => <section key={section.title}>
      <h3>{section.title}</h3>
      {section.lead ? <p><Rich rich={section.lead} /></p> : null}
      {section.items ? <ul>{section.items.map((item, index) => <li key={index}><Rich rich={item} /></li>)}</ul> : null}
      {section.tail ? <p><Rich rich={section.tail} /></p> : null}
    </section>)}
    {children}
    <p className="shop-privacy__version"><em>Versão deste aviso: {PRIVACY_NOTICE_VERSION}.</em></p>
  </div>;
}

/**
 * O BOTAO QUE ABRE O AVISO NO FECHAMENTO (e na mesa). Informativo: abrir nao
 * aceita termo nem muda consentimento. Mora no MESMO modulo do aviso desde
 * 02/10/2026: os dois so existem juntos (o botao abre a folha com o aviso), e
 * um pedaco de 600 bytes so para ele custava uma ida a rede e um arquivo a
 * mais no orcamento da loja.
 */
export function CheckoutPrivacyNotice({ onOpen }: { onOpen(): void }) {
  return <button type="button" className="shop-co__privacy-link shop-checkout-privacy"
    aria-label="Abrir aviso de privacidade" aria-haspopup="dialog" onClick={onOpen}>
    <Icon name="info" />
    <span className="shop-checkout-privacy__copy">
      <strong>Aviso de privacidade</strong>
      <span className="shop-co__privacy-summary">Dados usados para concluir o pedido.</span>
    </span>
    <Icon name="chevron-right" />
  </button>;
}
