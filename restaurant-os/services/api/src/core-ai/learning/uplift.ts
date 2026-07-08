/**
 * Aprendizado CAUSAL (uplift) — núcleo PURO. O bandit (Passo 2) mede a taxa de
 * sucesso BRUTA por tipo×contexto, mas isso é confundido pelo contexto: uma
 * recomendação pode "acertar" 92% só porque aquele momento resolve sozinho.
 *
 * O uplift separa o joio: compara a resolução quando a recomendação foi ACEITA
 * (tratado) vs quando NÃO foi (controle). A diferença é o efeito OBSERVADO de
 * agir sobre a sugestão — o que de fato move a agulha, não o que resolveria de
 * qualquer jeito. É observacional (o gestor escolhe o que aceitar), então vem
 * com honestidade: só é "confiável" com amostra mínima nos dois grupos.
 */

export const CAUSAL_MIN_GROUP = 3;

export interface CausalObservation {
  kind: string;
  bucket: string;
  acted: boolean; // a recomendação foi aceita/aplicada
  resolved: boolean; // a situação resolveu no mundo (desfecho observado)
}

export interface UpliftArm {
  key: string; // kind::bucket
  kind: string;
  bucket: string;
  treated: number;
  treatedResolved: number;
  treatedRate: number; // P(resolveu | aceitou)
  control: number;
  controlResolved: number;
  controlRate: number; // P(resolveu | não aceitou)
  upliftPp: number; // (treatedRate - controlRate) × 100, em pontos percentuais
  sample: number;
  confident: boolean; // amostra mínima nos DOIS grupos
}

function rate(resolved: number, total: number): number {
  return total > 0 ? resolved / total : 0;
}

/**
 * Estima o uplift por (tipo × contexto). Puro e determinístico. Ordena os
 * confiáveis por uplift (maior efeito primeiro); os de amostra fraca vão depois.
 */
export function computeUplift(
  observations: CausalObservation[],
  minGroup: number = CAUSAL_MIN_GROUP,
): UpliftArm[] {
  const groups = new Map<string, CausalObservation[]>();
  for (const o of observations) {
    const key = `${o.kind}::${o.bucket}`;
    const list = groups.get(key) ?? [];
    list.push(o);
    groups.set(key, list);
  }

  const arms: UpliftArm[] = [];
  for (const [key, list] of groups) {
    const [kind, bucket] = key.split('::');
    const treatedList = list.filter((o) => o.acted);
    const controlList = list.filter((o) => !o.acted);
    const treated = treatedList.length;
    const control = controlList.length;
    const treatedResolved = treatedList.filter((o) => o.resolved).length;
    const controlResolved = controlList.filter((o) => o.resolved).length;
    const treatedRate = rate(treatedResolved, treated);
    const controlRate = rate(controlResolved, control);
    arms.push({
      key,
      kind: kind ?? key,
      bucket: bucket ?? '',
      treated,
      treatedResolved,
      treatedRate: Math.round(treatedRate * 100) / 100,
      control,
      controlResolved,
      controlRate: Math.round(controlRate * 100) / 100,
      upliftPp: Math.round((treatedRate - controlRate) * 100),
      sample: list.length,
      confident: treated >= minGroup && control >= minGroup,
    });
  }

  return arms.sort((a, b) => {
    if (a.confident !== b.confident) return a.confident ? -1 : 1;
    return b.upliftPp - a.upliftPp || b.sample - a.sample;
  });
}
