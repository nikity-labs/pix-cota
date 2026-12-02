import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { api, parse } from "@/lib/api";
import { brl, receivedSharesText } from "@/lib/fund-format";
import { fundName } from "../../shared/fund";

export const Route = createFileRoute("/recibo/$id")({
  loader: async ({ params: { id } }) => {
    const response = await api.receipts[":id"].$get({ param: { id } });
    if (response.status === 404) throw notFound();
    return parse(response);
  },
  notFoundComponent: () => <h1 className="page-title">Comprovante não encontrado.</h1>,
  component: Receipt,
});

function Receipt() {
  const receipt = Route.useLoaderData();
  const { id } = Route.useParams();
  return (
    <>
      <h1 className="page-title">Comprovante da aplicação</h1>
      <Card>
        <CardHeader className="gap-2 sm:px-6">
          <StatusBadge success>Aplicação concluída</StatusBadge>
          <CardDescription>{fundName} · Pix simulado</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 sm:px-6">
          <div className="flex flex-col gap-1">
            <p className="text-2xl font-semibold tabular-nums">
              {brl.format(receipt.amountCents / 100)} pagos
            </p>
            <p className="text-muted-foreground">
              {receivedSharesText(receipt.amountCents / receipt.sharePriceCents)}
            </p>
          </div>
          <a
            className={buttonVariants({ size: "lg" })}
            href={`https://sepolia.basescan.org/tx/${receipt.shareTxHash}`}
          >
            Conferir no BaseScan
          </a>
        </CardContent>
      </Card>
      <Link
        className={buttonVariants({ variant: "outline", size: "lg" })}
        to="/avaliadores"
        search={{ order: id }}
      >
        Para avaliadores
      </Link>
      <Link className={buttonVariants({ variant: "ghost", size: "lg" })} to="/">
        Voltar ao início
      </Link>
    </>
  );
}
