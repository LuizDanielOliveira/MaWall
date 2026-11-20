/**
 * O DIA DA FILIAL que esta valendo agora (`AAAA-MM-DD`, no fuso da filial).
 *
 *   const day = useBranchDay();     // "2026-11-20"
 *   useQuery({ queryKey: ownerKeys.channels(day, lens.brandId), ... });
 *
 * Confere a cada minuto e ao voltar para o app: passou da meia-noite da
 * filial, a chave muda e as leituras do dia novo comecam sozinhas.
 */
import { useEffect, useState } from "react";
import { branchDateKey } from "../lib/owner-today-model";
import { useOwner } from "./use-owner";

export function useBranchDay(): string {
  const { region } = useOwner();
  const [day, setDay] = useState(() => branchDateKey(Date.now(), region.timeZone));
  useEffect(() => {
    const check = () => setDay(branchDateKey(Date.now(), region.timeZone));
    check();
    const timer = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [region.timeZone]);
  return day;
}
