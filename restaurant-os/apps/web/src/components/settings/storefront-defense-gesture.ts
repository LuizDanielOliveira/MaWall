import { useEffect, useState } from "react";
import type { StorefrontConfig, StorefrontConfigInput } from "../../lib/api";

/*
 * O GESTO DO MODO DEFENSIVO (AF6) fora do arquivo do bloco: o painel Protecao
 * e o cartao do quadro de Avancado chamam o MESMO gancho, e arquivo de
 * componente que exporta gancho quebra o recarregamento a quente
 * (`react-refresh/only-export-components`, regra bloqueante do lint). O
 * porque de cada escolha (estado DERIVADO dos valores, volta no aparelho) esta
 * no cabecalho de `StorefrontDefenseBlock.tsx`.
 */

/**
 * ESPELHO DO SERVIDOR — `storefront-admin.service.ts`, ramo `defensiveMode`.
 *
 * Sao os quatro valores que o PUT grava. Ficam aqui porque a tela precisa
 * RECONHECER o conjunto para dizer "aplicado" sem guardar estado proprio. Se o
 * conjunto mudar la, muda aqui junto: um espelho que envelhece faz a tela
 * afirmar o contrario do que o banco tem.
 */
const CONJUNTO_DEFENSIVO = {
  hourlyCap: 10,
  autoAccept: false,
  maxChangeCents: 0,
  changeHourlyCapCents: 0,
} as const;

type DefenseSnapshot = {
  savedAt: string;
  hourlyCap: number;
  autoAccept: boolean;
  maxChangeCents: number;
  changeHourlyCapCents: number;
};

const SNAPSHOT_PREFIX = "ros.storefront.defense.";

function readSnapshot(branchId: string | null): DefenseSnapshot | null {
  if (!branchId) return null;
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_PREFIX + branchId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DefenseSnapshot>;
    if (
      typeof parsed.savedAt !== "string" ||
      typeof parsed.hourlyCap !== "number" ||
      typeof parsed.autoAccept !== "boolean" ||
      typeof parsed.maxChangeCents !== "number" ||
      typeof parsed.changeHourlyCapCents !== "number"
    ) {
      return null;
    }
    return parsed as DefenseSnapshot;
  } catch {
    // Modo privativo, cota estourada ou JSON corrompido. Sem retrato a tela
    // avisa que a volta e campo a campo, que e melhor que restaurar lixo.
    return null;
  }
}

function writeSnapshot(branchId: string | null, snapshot: DefenseSnapshot) {
  if (!branchId) return;
  try {
    window.localStorage.setItem(
      SNAPSHOT_PREFIX + branchId,
      JSON.stringify(snapshot),
    );
  } catch {
    // Falhar aqui nao pode impedir a defesa: o botao continua apertando os
    // tetos, e o que se perde e apenas o atalho de volta.
  }
}

/**
 * O GESTO DO MODO DEFENSIVO, num lugar so: o painel Protecao e o cartao do
 * quadro (um toque, SPEC §1.1) chamam o MESMO retrato e o MESMO PUT.
 */
export function useDefenseGesture({
  data,
  branchId,
  onCommit,
}: {
  data: StorefrontConfig;
  branchId: string | null;
  onCommit: (patch: Partial<StorefrontConfigInput>) => void;
}) {
  const [snapshot, setSnapshot] = useState<DefenseSnapshot | null>(() =>
    readSnapshot(branchId),
  );

  useEffect(() => setSnapshot(readSnapshot(branchId)), [branchId]);

  const applied =
    data.hourlyCap === CONJUNTO_DEFENSIVO.hourlyCap &&
    data.autoAccept === CONJUNTO_DEFENSIVO.autoAccept &&
    data.maxChangeCents === CONJUNTO_DEFENSIVO.maxChangeCents &&
    data.changeHourlyCapCents === CONJUNTO_DEFENSIVO.changeHourlyCapCents;

  function ligarDefesa() {
    // So fotografa o que o servidor de fato informou. Um retrato com buraco
    // restauraria a loja para um estado que nunca existiu — e o retrato antigo
    // deste aparelho, se houver, continua sendo a melhor volta disponivel.
    const completo =
      Number.isFinite(data.hourlyCap) &&
      Number.isFinite(data.maxChangeCents) &&
      Number.isFinite(data.changeHourlyCapCents);

    if (completo) {
      const retrato: DefenseSnapshot = {
        savedAt: new Date().toISOString(),
        hourlyCap: data.hourlyCap,
        autoAccept: data.autoAccept,
        maxChangeCents: data.maxChangeCents,
        changeHourlyCapCents: data.changeHourlyCapCents,
      };
      // O retrato e tirado ANTES do PUT: se a escrita falhar, o pior caso e um
      // retrato igual ao estado atual, que restaura para o mesmo lugar. Tirar
      // depois arriscaria fotografar ja o conjunto defensivo e perder a volta.
      writeSnapshot(branchId, retrato);
      setSnapshot(retrato);
    }

    // A defesa NUNCA depende do retrato: apertar os freios e o que nao pode
    // falhar, e a volta e conveniencia.
    onCommit({ defensiveMode: true });
  }

  function voltar(retrato: DefenseSnapshot) {
    // Um PUT so com os quatro campos: e isso que faz a volta ser UM clique.
    onCommit({
      hourlyCap: retrato.hourlyCap,
      autoAccept: retrato.autoAccept,
      maxChangeCents: retrato.maxChangeCents,
      changeHourlyCapCents: retrato.changeHourlyCapCents,
    });
  }

  return { applied, snapshot, apply: ligarDefesa, restore: voltar };
}
