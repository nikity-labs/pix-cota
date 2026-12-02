import { queryOptions } from "@tanstack/react-query";
import { api, parse } from "@/lib/api";

export const redemptionsQuery = queryOptions({
  queryKey: ["redemptions"],
  queryFn: () => parse(api.redemptions.$get()),
});

export const redemptionOfferQuery = queryOptions({
  queryKey: ["redemption-offer"],
  queryFn: () => parse(api.redemptions.offer.$get()),
  retry: false,
  refetchOnWindowFocus: false,
});

export function redemptionStatus(redemption: {
  paidAt: string | null;
  txHash: string | null;
  failed: boolean;
  rejected?: boolean | null;
}) {
  if (redemption.paidAt) return "Pix simulado enviado";
  if (redemption.rejected === true) return "Resgate rejeitado na verificação";
  if (redemption.failed && redemption.rejected === null)
    return "Status temporariamente indisponível";
  if (redemption.failed) return "Resgate interrompido";
  return redemption.txHash ? "Enviando Pix simulado" : "Confirmando resgate";
}
