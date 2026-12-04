import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { api, parse } from "@/lib/api";
import { brl, sharesText } from "@/lib/fund-format";
import { ordersQuery } from "@/lib/orders";
import { redemptionOfferQuery, redemptionsQuery, redemptionStatus } from "@/lib/redemptions";
import { authClient } from "@/lib/session";
import { cn } from "@/lib/utils";
import { sharePriceCents, unitsPerShare } from "../../../shared/fund";
import { loginPasskeyContext } from "../../../shared/passkey";

const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const historyLink = cn(buttonVariants({ variant: "link", size: "lg" }), "px-0");

export const Route = createFileRoute("/_authenticated/meus-investimentos")({
  loader: ({ context }) => context.queryClient.query(ordersQuery),
  component: Investments,
});

function Investments() {
  const router = useRouter();
  const { queryClient, user } = Route.useRouteContext();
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
  // Confirmed operations refresh both the position and the redemption offer.
  const positionVersion = [
    String(confirmed.length),
    String(redemptions.filter((item) => item.txHash).length),
  ];
  const position = useQuery({
    queryKey: ["positions", ...positionVersion],
    queryFn: () => parse(api.positions.$get()),
    staleTime: 0,
    retry: false,
  });
  const shares =
    position.data && !position.isError ? Number(position.data.units) / unitsPerShare : undefined;
  const hasShares = (shares ?? 0) > 0;
  const offer = useQuery({
    ...redemptionOfferQuery,
    queryKey: [...redemptionOfferQuery.queryKey, ...positionVersion],
    enabled: hasShares,
  });
  const canRedeem = hasShares && offer.isSuccess && (offer.data?.units ?? 0) > 0;
  const positionValue = shares === undefined ? undefined : (shares * sharePriceCents) / 100;
  const name = user.isAnonymous ? "Cliente de demonstração" : user.name?.trim();
  const addLogin = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.passkey.addPasskey({ context: loginPasskeyContext });
      if (error) throw new Error("Falha ao cadastrar outro acesso.");
    },
  });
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
          {signOut.isPending && <Spinner />}
          Sair
        </Button>
      </header>
      {signOut.error && <FieldError>Não foi possível sair. Tente novamente.</FieldError>}
      <h1 className="page-title">Meus investimentos</h1>
      <Card>
        <CardHeader className="sm:px-6">
          <CardTitle>
            <h2>Sua posição</h2>
          </CardTitle>
        </CardHeader>
        <CardContent aria-live="polite" className="flex flex-col gap-1 sm:px-6">
          {positionValue !== undefined && shares !== undefined ? (
            <>
              <p className="text-3xl font-semibold tabular-nums">{brl.format(positionValue)}</p>
              <p className="text-muted-foreground">{sharesText(shares)}</p>
              {hasShares && offer.isSuccess && !offer.data?.units && (
                <p className="text-muted-foreground">Nenhuma cota disponível para resgate.</p>
              )}
              {hasShares && offer.isError && (
                <p className="text-muted-foreground">Não foi possível consultar o resgate.</p>
              )}
              {shares === 0 && (
                <p className="text-muted-foreground">
                  {confirmed.length > 0
                    ? "Você está sem cotas"
                    : "Você ainda não tem investimentos"}
                </p>
              )}
            </>
          ) : (
            <p className="flex items-center gap-2 text-muted-foreground">
              {position.isPending && <Spinner />}
              {position.isPending ? "Consultando saldo…" : "Saldo indisponível"}
            </p>
          )}
        </CardContent>
        <CardFooter className="flex flex-wrap gap-3 sm:px-6">
          <Link className={buttonVariants({ size: "lg" })} to="/carteira" search={{}}>
            Investir
          </Link>
          {canRedeem && (
            <Link
              className={buttonVariants({ size: "lg", variant: "outline" })}
              to="/resgate"
              search={{}}
            >
              Resgatar
            </Link>
          )}
        </CardFooter>
      </Card>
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
                  <p className="text-muted-foreground">{sharesText(operation.shares)}</p>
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
      {!user.isAnonymous && (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">Outra forma de entrar</summary>
          <p className="my-3 text-muted-foreground">
            Você pode cadastrar outro acesso para entrar na conta. Para resgatar, continue usando o
            acesso original.
          </p>
          <Button variant="outline" disabled={addLogin.isPending} onClick={() => addLogin.mutate()}>
            {addLogin.isPending && <Spinner />} Cadastrar outro acesso
          </Button>
          {addLogin.isSuccess && <p role="status">Acesso cadastrado.</p>}
          {addLogin.isError && (
            <FieldError>Não foi possível cadastrar. Tente novamente.</FieldError>
          )}
        </details>
      )}
    </div>
  );
}
