import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field";
import { StatusBadge } from "@/components/ui/status-badge";
import { api, parse } from "@/lib/api";
import { brl, sharesText } from "@/lib/fund-format";
import { ordersQuery } from "@/lib/orders";
import { redemptionOfferQuery, redemptionsQuery, redemptionStatus } from "@/lib/redemptions";
import { authClient } from "@/lib/session";
import { cn } from "@/lib/utils";
import { fundName, sharePriceCents, unitsPerShare } from "../../../shared/fund";

const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const historyLink = cn(buttonVariants({ variant: "link", size: "lg" }), "px-0");

export const Route = createFileRoute("/_authenticated/meus-investimentos")({
  validateSearch: ({ fundo }: Record<string, unknown>): { fundo?: "exemplo" } =>
    fundo === "exemplo" ? { fundo } : {},
  loader: ({ context }) => context.queryClient.query(ordersQuery),
  component: Investments,
});

function Investments() {
  const router = useRouter();
  const { queryClient, user } = Route.useRouteContext();
  const { fundo } = Route.useSearch();
  const { data: orders } = useSuspenseQuery({
    ...ordersQuery,
    refetchInterval: ({ state }) =>
      state.data?.some((order) => order.pixPaidAt && !order.shareTxHash) ? 2_000 : false,
  });
  const { data: redemptions = [] } = useQuery({
    ...redemptionsQuery,
    refetchInterval: ({ state }) =>
      state.data?.some((item) => !item.paidAt && !item.failed) ? 2_000 : false,
  });
  const operations = [
    ...orders.map((item) => ({
      id: item.id,
      createdAt: item.createdAt,
      amountCents: item.amountCents,
      shares: item.amountCents / item.sharePriceCents,
      label: "Aplicação",
      status: item.shareTxHash
        ? "Concluída"
        : item.pixPaidAt
          ? "Em processamento"
          : "Aguardando Pix",
      complete: Boolean(item.shareTxHash),
    })),
    ...redemptions.map((item) => ({
      id: item.id,
      createdAt: item.createdAt,
      amountCents: item.amountCents,
      shares: item.units / unitsPerShare,
      label: "Resgate",
      status: redemptionStatus(item),
      complete: Boolean(item.paidAt),
    })),
  ].toSorted((left, right) => right.createdAt.localeCompare(left.createdAt));
  const confirmed = orders.filter((order) => order.shareTxHash);
  const position = useQuery({
    // An issuance or redemption confirmation triggers a new balance read.
    queryKey: ["positions", confirmed.length, redemptions.filter((item) => item.txHash).length],
    queryFn: () => parse(api.positions.$get()),
    staleTime: 0,
    retry: false,
  });
  const shares = position.data ? Number(position.data.units) / unitsPerShare : undefined;
  const redemptionOffer = useQuery({
    ...redemptionOfferQuery,
    enabled: fundo === "exemplo" && (shares ?? 0) > 0,
  });
  const balanceText =
    shares !== undefined
      ? sharesText(shares)
      : position.isPending
        ? "Consultando saldo…"
        : "Saldo indisponível";
  const positionValue = shares === undefined ? undefined : (shares * sharePriceCents) / 100;
  const investedCents = confirmed.reduce((total, order) => total + order.amountCents, 0);
  const hasInvestment = confirmed.length > 0 || (shares ?? 0) > 0;
  const name = user.isAnonymous ? "Cliente de demonstração" : user.name?.trim();
  const signOut = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signOut();
      if (error) throw new Error(error.message ?? "Falha ao sair.");
    },
    onSuccess: async () => {
      queryClient.clear();
      await router.navigate({ to: "/" });
    },
  });

  if (fundo) {
    return (
      <>
        <h1 className="page-title">{fundName}</h1>
        <Card>
          <CardHeader className="sm:px-6">
            <CardTitle>Sua posição</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 sm:px-6">
            <p className="text-2xl font-semibold tabular-nums" aria-live="polite">
              {balanceText}
            </p>
            {positionValue !== undefined && <p>Valor da posição · {brl.format(positionValue)}</p>}
            <p className="text-muted-foreground">
              Preço da cota · {brl.format(sharePriceCents / 100)}
            </p>
            {shares !== undefined && shares > 0 && (
              <>
                {redemptionOffer.data && redemptionOffer.data.units > 0 && (
                  <Link className={buttonVariants({ size: "lg" })} to="/resgate" search={{}}>
                    Resgatar
                  </Link>
                )}
                {redemptionOffer.isError && <p>Resgate indisponível no momento.</p>}
                {redemptionOffer.isSuccess && !redemptionOffer.data?.units && (
                  <p>
                    Suas cotas atuais ainda não estão disponíveis para resgate nesta demonstração.
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
        <Link
          className={buttonVariants({ variant: "ghost", size: "lg" })}
          to="/meus-investimentos"
          search={{}}
        >
          Voltar aos meus investimentos
        </Link>
      </>
    );
  }

  return (
    <div
      data-investments-overview
      className="flex min-w-0 flex-col gap-8 px-1 py-2 sm:gap-10 sm:px-4 sm:py-6"
    >
      <header className="flex items-center justify-between gap-4">
        <p className="min-w-0 text-sm wrap-anywhere text-muted-foreground">
          {name ? `Olá, ${name}` : "Olá!"}
        </p>
        <Button
          size="lg"
          className="px-2.5"
          variant="ghost"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          Sair
        </Button>
      </header>
      {signOut.error && <FieldError>{signOut.error.message}</FieldError>}
      <h1 className="page-title">Meus investimentos</h1>
      <section aria-labelledby="funds-heading" className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="funds-heading" className="text-xl font-semibold tracking-tight">
            Seus fundos
          </h2>
          <Link className={buttonVariants({ size: "lg" })} to="/carteira" search={{}}>
            {hasInvestment ? "Novo investimento" : "Fazer meu primeiro investimento"}
          </Link>
        </div>
        {shares !== undefined && shares > 0 && positionValue !== undefined && (
          <Link
            className="rounded-xl outline-offset-4 focus-visible:outline-2"
            to="/meus-investimentos"
            search={{ fundo: "exemplo" }}
          >
            <Card className="hover:bg-muted">
              <CardContent className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:flex-nowrap sm:px-6">
                <div className="min-w-0 flex-1 basis-28">
                  <CardTitle>{fundName}</CardTitle>
                  <p className="mt-1 text-muted-foreground">{sharesText(shares)}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-xs text-muted-foreground">Valor da posição</p>
                  <p className="text-xl font-semibold tabular-nums sm:text-2xl">
                    {brl.format(positionValue)}
                  </p>
                </div>
              </CardContent>
            </Card>
          </Link>
        )}
        {(shares === undefined || shares === 0) && (
          <Card>
            <CardContent aria-live="polite" className="flex flex-col gap-1 sm:px-6">
              <p className="font-medium">
                {shares === 0
                  ? hasInvestment
                    ? "Você está sem cotas neste fundo"
                    : "Você ainda não tem investimentos"
                  : balanceText}
              </p>
              {shares === 0 && <p className="text-muted-foreground">{balanceText}</p>}
              {position.isError && confirmed.length > 0 && (
                <p className="text-muted-foreground">
                  Valor aplicado · {brl.format(investedCents / 100)}
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </section>
      <section aria-labelledby="operation-history" className="flex flex-col gap-3">
        <h2 id="operation-history" className="text-xl font-semibold tracking-tight">
          Histórico de operações
        </h2>
        {operations.length === 0 ? (
          <p className="text-muted-foreground">Nenhuma operação ainda.</p>
        ) : (
          <Card className="py-0">
            <ul className="divide-y divide-border">
              {operations.map((operation) => (
                <li key={operation.id} className="flex flex-col gap-1.5 px-4 pt-4 pb-2 sm:px-6">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="font-semibold">{operation.label}</p>
                      <StatusBadge success={operation.complete}>{operation.status}</StatusBadge>
                    </div>
                    <p className="shrink-0 font-semibold tabular-nums">
                      {brl.format(operation.amountCents / 100)}
                    </p>
                  </div>
                  <p className="text-muted-foreground">
                    {fundName} · {sharesText(operation.shares)}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-x-4">
                    <time className="text-xs text-muted-foreground" dateTime={operation.createdAt}>
                      {date.format(new Date(operation.createdAt))}
                    </time>
                    {operation.label === "Resgate" ? (
                      <Link className={historyLink} to="/resgate" search={{ id: operation.id }}>
                        {operation.complete ? "Ver comprovante" : "Acompanhar resgate"}
                      </Link>
                    ) : operation.complete ? (
                      <Link className={historyLink} to="/recibo/$id" params={{ id: operation.id }}>
                        Ver comprovante
                      </Link>
                    ) : (
                      <Link className={historyLink} to="/carteira" search={{ order: operation.id }}>
                        Acompanhar aplicação
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}
