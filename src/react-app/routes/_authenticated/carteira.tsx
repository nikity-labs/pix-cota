import { noop, queryOptions, useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, parse } from "@/lib/api";
import { brl, receivedSharesText, sharesText } from "@/lib/fund-format";
import { authClient } from "@/lib/session";
import { maxInvestmentCents, sharePriceCents } from "../../../shared/fund";

const ordersQuery = queryOptions({
  queryKey: ["orders"],
  queryFn: () => parse(api.orders.$get()),
});

const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 2 });

export const Route = createFileRoute("/_authenticated/carteira")({
  validateSearch: ({ order }: Record<string, unknown>): { order?: string } =>
    typeof order === "string" ? { order } : {},
  loader: ({ context }) => {
    // Wallet creation runs in the background so the simulated Pix can be tested without the RPC.
    void context.queryClient
      .query({ queryKey: ["wallet"], queryFn: () => parse(api.wallet.$get()) })
      .catch(noop);
    return context.queryClient.query(ordersQuery);
  },
  component: Wallet,
});

function Wallet() {
  const router = useRouter();
  const navigate = Route.useNavigate();
  const { order: orderId } = Route.useSearch();
  const { queryClient, user } = Route.useRouteContext();
  const { data: orders } = useSuspenseQuery({
    ...ordersQuery,
    refetchInterval: ({ state }) =>
      state.data?.some((item) => item.id === orderId && item.pixPaidAt && !item.shareTxHash)
        ? 2_000
        : false,
  });
  const order = orders.find((item) => item.id === orderId);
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
    <>
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Olá, {user.name}</h1>
        <Button
          variant="ghost"
          disabled={signOut.isPending || createOrder.isPending || pay.isPending}
          onClick={() => signOut.mutate()}
        >
          Sair
        </Button>
      </header>
      {signOut.error && <p role="alert">{signOut.error.message}</p>}

      {order ? (
        <Card>
          <CardHeader>
            <CardTitle role="status">
              {order.shareTxHash
                ? "Aplicação concluída"
                : order.pixPaidAt
                  ? "Pix confirmado"
                  : "Aguardando pagamento"}
            </CardTitle>
            <CardDescription>Fundo Exemplo (fictício)</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {order.shareTxHash && <h2 className="font-medium">Comprovante da aplicação</h2>}
            <p className="text-2xl font-semibold">
              {brl.format(order.amountCents / 100)}
              {order.pixPaidAt && " pagos"}
            </p>
            <p>
              {order.shareTxHash
                ? receivedSharesText(order.amountCents / order.sharePriceCents)
                : `${sharesText(order.amountCents / order.sharePriceCents)} no pedido`}
            </p>
            {order.shareTxHash ? (
              <a
                className="underline"
                href={`https://sepolia.basescan.org/tx/${order.shareTxHash}`}
                target="_blank"
                rel="noreferrer"
              >
                Conferir no BaseScan
              </a>
            ) : order.pixPaidAt ? (
              <IssuanceStatus key={order.id} orderId={order.id} paidAt={order.pixPaidAt} />
            ) : (
              <>
                <Button size="lg" disabled={pay.isPending} onClick={() => pay.mutate(order.id)}>
                  {pay.isPending ? "Confirmando Pix…" : "Simular pagamento Pix"}
                </Button>
                {pay.error && pay.variables === order.id && <p role="alert">{pay.error.message}</p>}
              </>
            )}
            <Link className="underline" to="/carteira" search={{}}>
              Voltar ao Fundo Exemplo
            </Link>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              {reviewCents === null ? "Fundo Exemplo (fictício)" : "Revise a compra"}
            </CardTitle>
            <CardDescription>{brl.format(sharePriceCents / 100)} por cota</CardDescription>
          </CardHeader>
          <CardContent>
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
                    aria-describedby={
                      invalid ? "investment-hint investment-error" : "investment-hint"
                    }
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
                  <p id="investment-hint" className="text-sm text-muted-foreground">
                    Digite só os números. Para R$ 1,00, digite 100.
                  </p>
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
                <p className="text-2xl font-semibold">
                  {sharesText(reviewCents / sharePriceCents)}
                </p>
                {reviewCents < sharePriceCents && (
                  <p>{percent.format(reviewCents / sharePriceCents)} de uma cota</p>
                )}
                <p>
                  Você paga {brl.format(reviewCents / 100)} e recebe{" "}
                  {sharesText(reviewCents / sharePriceCents)} do Fundo Exemplo.
                </p>
                <Button
                  size="lg"
                  disabled={createOrder.isPending}
                  onClick={() => createOrder.mutate(reviewCents)}
                >
                  {createOrder.isPending ? "Preparando Pix…" : "Prosseguir para o Pix"}
                </Button>
                <Button
                  variant="ghost"
                  disabled={createOrder.isPending}
                  onClick={() => {
                    createOrder.reset();
                    setReviewCents(null);
                  }}
                >
                  Alterar valor
                </Button>
                {createOrder.error && <p role="alert">{createOrder.error.message}</p>}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {!order && (
        <Card>
          <CardHeader>
            <CardTitle>Seus pedidos</CardTitle>
          </CardHeader>
          <CardContent>
            {orders.length === 0 ? (
              <p className="text-muted-foreground">Nenhum pedido ainda.</p>
            ) : (
              <ul aria-label="Pedidos" className="flex flex-col gap-2">
                {orders.map((item) => (
                  <li key={item.id}>
                    <Link to="/carteira" search={{ order: item.id }} className="underline">
                      {brl.format(item.amountCents / 100)} ·{" "}
                      {item.shareTxHash
                        ? "Aplicação concluída"
                        : item.pixPaidAt
                          ? "Pix confirmado"
                          : "Pix pendente"}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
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
      <p>Estamos emitindo suas cotas. O comprovante aparece aqui quando estiver pronto.</p>
      {canRetry && (
        <>
          <Button variant="outline" disabled={issue.isPending} onClick={() => issue.mutate()}>
            {issue.isPending ? "Solicitando emissão…" : "Tentar emissão novamente"}
          </Button>
          {issue.error && <p role="alert">{issue.error.message}</p>}
        </>
      )}
    </>
  );
}
