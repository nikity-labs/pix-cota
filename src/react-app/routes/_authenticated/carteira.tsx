import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { api, parse } from "@/lib/api";
import { brl, receivedSharesText, sharesText } from "@/lib/fund-format";
import { ordersQuery, orderStatus } from "@/lib/orders";
import { cn } from "@/lib/utils";
import { fundName, maxInvestmentCents, sharePriceCents } from "../../../shared/fund";

const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 2 });

export const Route = createFileRoute("/_authenticated/carteira")({
  validateSearch: ({ order }: Record<string, unknown>): { order?: string } =>
    typeof order === "string" ? { order } : {},
  loader: ({ context }) => context.queryClient.query(ordersQuery),
  component: Purchase,
});

function Purchase() {
  const navigate = Route.useNavigate();
  const { order: orderId } = Route.useSearch();
  const { queryClient } = Route.useRouteContext();
  const {
    data: orders,
    failureCount,
    isRefetchError,
  } = useSuspenseQuery({
    ...ordersQuery,
    refetchInterval: ({ state }) =>
      state.data?.some(
        (item) =>
          item.id === orderId &&
          !item.shareTxHash &&
          (item.pixPaidAt || state.fetchFailureCount > 0),
      )
        ? 1_000
        : false,
  });
  const order = orders.find((item) => item.id === orderId);
  const refreshFailed = isRefetchError || failureCount > 0;
  const [inputCents, setInputCents] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const [reviewCents, setReviewCents] = useState<number | null>(null);
  const refreshOrders = () => queryClient.invalidateQueries({ queryKey: ordersQuery.queryKey });

  const createOrder = useMutation({
    mutationFn: (amountCents: number) => parse(api.orders.$post({ json: { amountCents } })),
    onSuccess: async (created) => {
      queryClient.setQueryData(ordersQuery.queryKey, (current) => [
        created,
        ...(current ?? []).filter((item) => item.id !== created.id),
      ]);
      await navigate({ search: { order: created.id }, replace: true });
      setReviewCents(null);
      setInputCents(0);
      await refreshOrders();
    },
  });
  const pay = useMutation({
    mutationFn: (id: string) => parse(api.orders[":id"]["simulate-pix"].$post({ param: { id } })),
    onSuccess: async ({ pixPaidAt }, id) => {
      queryClient.setQueryData(ordersQuery.queryKey, (current) =>
        current?.map((item) => (item.id === id ? { ...item, pixPaidAt } : item)),
      );
      await refreshOrders();
    },
  });
  return (
    <>
      <h1 className="page-title">
        {order?.shareTxHash
          ? "Comprovante da aplicação"
          : order
            ? "Pagamento Pix"
            : reviewCents === null
              ? "Novo investimento"
              : "Revise a compra"}
      </h1>
      {order ? (
        <Card>
          <CardHeader className="gap-2 sm:px-6">
            <StatusBadge role="status" success={Boolean(order.pixPaidAt)}>
              {orderStatus(order)}
            </StatusBadge>
            <CardDescription>{fundName}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 sm:px-6">
            <div className="flex flex-col gap-1">
              <p className="text-2xl font-semibold tabular-nums">
                {brl.format(order.amountCents / 100)}
                {order.pixPaidAt && " pagos"}
              </p>
              <p className="text-muted-foreground">
                {order.shareTxHash
                  ? receivedSharesText(order.amountCents / order.sharePriceCents)
                  : `${sharesText(order.amountCents / order.sharePriceCents)} no pedido`}
              </p>
            </div>
            {order.shareTxHash ? (
              <div className="flex flex-col items-start gap-1">
                <a
                  className={cn(buttonVariants({ variant: "link", size: "lg" }), "self-start px-0")}
                  href={`https://sepolia.basescan.org/tx/${order.shareTxHash}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Conferir no BaseScan
                </a>
                <Link
                  className={cn(buttonVariants({ variant: "link", size: "lg" }), "self-start px-0")}
                  to="/avaliadores"
                  search={{ order: order.id }}
                >
                  Para avaliadores
                </Link>
              </div>
            ) : order.pixPaidAt ? (
              <IssuanceStatus key={order.id} orderId={order.id} paidAt={order.pixPaidAt} />
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Pagamento ainda não confirmado. As cotas só são emitidas após a confirmação do
                  Pix.
                </p>
                <Button size="lg" disabled={pay.isPending} onClick={() => pay.mutate(order.id)}>
                  {pay.isPending && <Spinner />}
                  {pay.isPending ? "Confirmando Pix…" : "Simular pagamento Pix"}
                </Button>
                {pay.error && pay.variables === order.id && (
                  <FieldError>{pay.error.message}</FieldError>
                )}
              </>
            )}
            {!order.shareTxHash && refreshFailed && (
              <p className="text-sm text-muted-foreground" aria-live="polite">
                Sem conexão no momento. Tentando atualizar novamente…
              </p>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="sm:px-6">
            <CardTitle>{fundName}</CardTitle>
            <CardDescription>{brl.format(sharePriceCents / 100)} por cota</CardDescription>
          </CardHeader>
          <CardContent className="sm:px-6">
            {reviewCents === null ? (
              <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (inputCents <= 0 || inputCents > maxInvestmentCents) {
                    setInvalid(true);
                    return;
                  }
                  setInvalid(false);
                  setReviewCents(inputCents);
                }}
              >
                <Field data-invalid={invalid}>
                  <FieldLabel htmlFor="investment">Quanto você quer investir?</FieldLabel>
                  <Input
                    id="investment"
                    inputMode="numeric"
                    placeholder={brl.format(0)}
                    value={inputCents === 0 ? "" : brl.format(inputCents / 100)}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? "investment-error" : undefined}
                    onPaste={(event) => {
                      if (!/^\d+$/.test(event.clipboardData.getData("text")))
                        event.preventDefault();
                    }}
                    onChange={(event) => {
                      const cents = Number(event.target.value.replace(/\D/g, ""));
                      if (!Number.isSafeInteger(cents)) return;
                      setInputCents(cents);
                      setInvalid(false);
                    }}
                  />
                  {invalid && (
                    <FieldError id="investment-error">
                      Informe um valor de R$ 0,01 a R$ 10.000,00.
                    </FieldError>
                  )}
                </Field>
                <Button size="lg" type="submit">
                  Revisar compra
                </Button>
              </form>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                  <p className="text-2xl font-semibold tabular-nums">
                    {sharesText(reviewCents / sharePriceCents)}
                  </p>
                  {reviewCents < sharePriceCents && (
                    <p className="text-sm text-muted-foreground">
                      {percent.format(reviewCents / sharePriceCents)} de uma cota
                    </p>
                  )}
                </div>
                <p>
                  Você paga {brl.format(reviewCents / 100)} e recebe{" "}
                  {sharesText(reviewCents / sharePriceCents)} do Fundo Exemplo.
                </p>
                <Button
                  size="lg"
                  disabled={createOrder.isPending}
                  onClick={() => createOrder.mutate(reviewCents)}
                >
                  {createOrder.isPending && <Spinner />}
                  {createOrder.isPending ? "Preparando Pix…" : "Prosseguir para o Pix"}
                </Button>
                <Button
                  variant="ghost"
                  size="lg"
                  disabled={createOrder.isPending}
                  onClick={() => {
                    createOrder.reset();
                    setReviewCents(null);
                  }}
                >
                  Alterar valor
                </Button>
                {createOrder.error && <FieldError>{createOrder.error.message}</FieldError>}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      <Link
        className={buttonVariants({
          variant: order?.shareTxHash ? "default" : "ghost",
          size: "lg",
        })}
        to="/meus-investimentos"
      >
        Voltar aos meus investimentos
      </Link>
    </>
  );
}

function IssuanceStatus({ orderId, paidAt }: { orderId: string; paidAt: string }) {
  const { queryClient } = Route.useRouteContext();
  const [canRetry, setCanRetry] = useState(false);
  const issue = useMutation({
    mutationFn: () => parse(api.orders[":id"].issue.$post({ param: { id: orderId } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ordersQuery.queryKey }),
  });

  useEffect(() => {
    const remaining = 15_000 - (Date.now() - Date.parse(paidAt));
    const timer = window.setTimeout(() => setCanRetry(true), Math.max(remaining, 0));
    return () => window.clearTimeout(timer);
  }, [paidAt]);

  return (
    <>
      <p className="flex items-center gap-2 text-muted-foreground" aria-live="polite">
        {!issue.isError && <Spinner />}
        Estamos emitindo suas cotas. O comprovante aparece aqui quando estiver pronto.
      </p>
      {canRetry && (
        <>
          <Button size="lg" disabled={issue.isPending} onClick={() => issue.mutate()}>
            {issue.isPending ? "Solicitando emissão…" : "Tentar emissão novamente"}
          </Button>
          {issue.error && <FieldError>{issue.error.message}</FieldError>}
        </>
      )}
    </>
  );
}
