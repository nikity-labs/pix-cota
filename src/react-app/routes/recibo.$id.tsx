import { createFileRoute, notFound } from "@tanstack/react-router";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, parse } from "@/lib/api";
import { brl, durationText, receivedSharesText } from "@/lib/fund-format";

export const Route = createFileRoute("/recibo/$id")({
  loader: async ({ params: { id } }) => {
    const response = await api.receipts[":id"].$get({ param: { id } });
    if (response.status === 404) throw notFound();
    return parse(response);
  },
  notFoundComponent: () => <p>Comprovante não encontrado.</p>,
  component: Receipt,
});

function Receipt() {
  const receipt = Route.useLoaderData();
  const timings = [
    ["Do login à confirmação do pedido", receipt.choiceMs],
    ["Do pedido ao pagamento", receipt.paymentMs],
    ["Do pagamento à emissão", receipt.issuanceMs],
    ["Tempo total desde o login", receipt.totalMs],
  ] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Comprovante da aplicação</CardTitle>
        <CardDescription>Fundo Exemplo (fictício) · Pix simulado</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-2xl font-semibold">{brl.format(receipt.amountCents / 100)} pagos</p>
        <p>{receivedSharesText(receipt.amountCents / receipt.sharePriceCents)}</p>
        <a className="underline" href={`https://sepolia.basescan.org/tx/${receipt.shareTxHash}`}>
          Conferir no BaseScan
        </a>
        {timings.some(([, milliseconds]) => milliseconds !== null) && (
          <details>
            <summary className="cursor-pointer">Tempos da demonstração</summary>
            <dl className="mt-2 flex flex-col gap-2">
              {timings.map(([label, milliseconds]) =>
                milliseconds === null ? null : (
                  <div key={label} className="flex justify-between gap-2">
                    <dt>{label}</dt>
                    <dd>{durationText(milliseconds)}</dd>
                  </div>
                ),
              )}
            </dl>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
