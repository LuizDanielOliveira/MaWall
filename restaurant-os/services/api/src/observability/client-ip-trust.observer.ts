import { Injectable } from '@nestjs/common';
import type { ClientIpKind } from '../security/client-ip';

/**
 * A API ESTA VENDO O IP DE VERDADE DO CLIENTE? — medido, e nao lido da
 * configuracao (contrato c3 da onda R1, 02/10/2026; achado X11).
 *
 * O PROBLEMA. Todo teto por IP da loja (pedido, cotacao, login, cadastro,
 * tentativas de cartao) e o "1o pedido por IP" so funcionam se `req.ip` for o
 * cliente. Ate a onda R0 nao era: era o no do proxy da Railway, e um estranho
 * gastava o teto de outro. A correcao depende de uma env (`TRUST_PROXY`) que o
 * dono troca na Railway — e uma env escrita nao prova nada: a borda pode
 * repassar o X-Forwarded-For do proprio cliente, e ai o "IP" vira escolha de
 * quem chama.
 *
 * A MEDIDA. O log de acesso ja classifica cada requisicao de `/api/public/`
 * (`clientIpKindOf`, sem gravar IP nenhum). Este observador guarda SO a
 * contagem dessas classes numa janela de 60 minutos em memoria (60 baldes de
 * um minuto) e responde uma pergunta: nesta janela, a API esta vendo
 * clientes PUBLICOS, e nenhum endereco de DOCUMENTACAO?
 *
 *   - `public` em 80% ou mais das amostras: o salto unico de `TRUST_PROXY`
 *     esta entregando o cliente (sobra espaco para a ponte da loja e servicos
 *     irmaos, que assinam o proprio endereco privado);
 *   - QUALQUER `documentation` (192.0.2/24, 198.51.100/24, 203.0.113/24,
 *     2001:db8::/32) reprova: essas faixas nao existem na internet, entao so
 *     aparecem como `req.ip` quando a borda repassou um XFF escrito a mao —
 *     exatamente a sonda de producao do `deploy-railway.md`;
 *   - menos de 3 amostras: "nao sei" vira `false`. O painel diz "ainda
 *     medindo", nunca "confiavel" sem prova.
 *
 * POR PROCESSO, de proposito: cada instancia da API mede o que ela mesma ve.
 * Nada aqui vai para banco, metrica rotulada ou log — so uma contagem que some
 * com o processo.
 *
 * A CONTRAPROVA DURA 24 HORAS (m5, revisao de seguranca da R1+R2). "Confiavel"
 * e AUSENCIA de contraprova: com `TRUST_PROXY` confiando demais, um XFF forjado
 * com IP publico nunca aparece como documentacao. A sonda do deploy-railway.md
 * (um XFF de documentacao escrito a mao) e a unica contraprova que existe —
 * e na janela de 60 min ela saia de cena em uma hora, e o painel voltava a
 * dizer "confiavel". Agora a ULTIMA documentacao vista reprova por 24 h.
 *
 * SO TEXTO. Este sinal escolhe frases no painel (as dicas de "mesma
 * internet"); NENHUM controle de seguranca pode decidir por ele — o spec
 * `client-ip-trust.observer.spec.ts` varre o codigo e prende quem o le.
 */
const WINDOW_MINUTES = 60;
const BUCKET_MS = 60_000;
const MIN_SAMPLES = 3;
const MIN_PUBLIC_SHARE = 0.8;
const DOCUMENTATION_MEMORY_MS = 24 * 3_600_000;

type Bucket = {
  minute: number;
  counts: Record<ClientIpKind, number>;
};

const emptyCounts = (): Record<ClientIpKind, number> => ({
  public: 0,
  private: 0,
  loopback: 0,
  documentation: 0,
  unknown: 0,
});

export type ClientIpTrustSnapshot = {
  samples: number;
  publicShare: number | null;
  documentation: number;
  trusted: boolean;
};

@Injectable()
export class ClientIpTrustObserver {
  private readonly buckets: Bucket[] = [];
  /** Quando a ultima amostra de documentacao foi vista (epoch ms). */
  private lastDocumentationAt: number | null = null;

  /** Uma requisicao de `/api/public/` foi classificada. */
  observe(kind: ClientIpKind, now: number = Date.now()): void {
    if (kind === 'documentation') this.lastDocumentationAt = now;
    const minute = Math.floor(now / BUCKET_MS);
    let bucket = this.buckets[this.buckets.length - 1];
    if (!bucket || bucket.minute !== minute) {
      bucket = { minute, counts: emptyCounts() };
      this.buckets.push(bucket);
      this.prune(minute);
    }
    bucket.counts[kind] = (bucket.counts[kind] ?? 0) + 1;
  }

  snapshot(now: number = Date.now()): ClientIpTrustSnapshot {
    const minute = Math.floor(now / BUCKET_MS);
    this.prune(minute);
    const totals = emptyCounts();
    for (const bucket of this.buckets) {
      for (const kind of Object.keys(totals) as ClientIpKind[]) {
        totals[kind] += bucket.counts[kind];
      }
    }
    const samples = Object.values(totals).reduce((sum, n) => sum + n, 0);
    const publicShare = samples > 0 ? totals.public / samples : null;
    return {
      samples,
      publicShare,
      documentation: totals.documentation,
      trusted:
        samples >= MIN_SAMPLES &&
        totals.documentation === 0 &&
        !this.documentationRemembered(now) &&
        (publicShare ?? 0) >= MIN_PUBLIC_SHARE,
    };
  }

  trusted(now: number = Date.now()): boolean {
    return this.snapshot(now).trusted;
  }

  private documentationRemembered(now: number): boolean {
    return (
      this.lastDocumentationAt !== null &&
      now - this.lastDocumentationAt < DOCUMENTATION_MEMORY_MS
    );
  }

  private prune(currentMinute: number) {
    const oldest = currentMinute - WINDOW_MINUTES + 1;
    while (this.buckets.length > 0 && this.buckets[0].minute < oldest) {
      this.buckets.shift();
    }
  }
}
