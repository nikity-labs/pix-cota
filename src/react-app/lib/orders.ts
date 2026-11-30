import { queryOptions } from "@tanstack/react-query";
import { api, parse } from "@/lib/api";

export const ordersQuery = queryOptions({
  queryKey: ["orders"],
  queryFn: () => parse(api.orders.$get()),
});

export function orderStatus(order: { shareTxHash: string | null; pixPaidAt: string | null }) {
  if (order.shareTxHash) return "Aplicação concluída";
  return order.pixPaidAt ? "Pix confirmado" : "Aguardando pagamento";
}
