import { queryOptions, useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { parseResponse } from "hono/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { authClient } from "@/lib/session";

const ordersQuery = queryOptions({
  queryKey: ["orders"],
  queryFn: () => parseResponse(api.orders.$get()),
});

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const Route = createFileRoute("/_authenticated/carteira")({
  loader: ({ context }) => context.queryClient.query(ordersQuery),
  component: Wallet,
});

function Wallet() {
  const router = useRouter();
  const { queryClient, user } = Route.useRouteContext();
  const { data: orders } = useSuspenseQuery(ordersQuery);

  const createOrder = useMutation({
    mutationFn: () => parseResponse(api.orders.$post({ json: { amountCents: 10_000 } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ordersQuery.queryKey }),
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
        <Button variant="ghost" onClick={() => signOut.mutate()}>
          Sair
        </Button>
      </header>
      {signOut.error && <p role="alert">{signOut.error.message}</p>}

      <Button size="lg" disabled={createOrder.isPending} onClick={() => createOrder.mutate()}>
        Criar pedido de R$ 100,00
      </Button>
      {createOrder.error && <p role="alert">{createOrder.error.message}</p>}

      <Card>
        <CardHeader>
          <CardTitle>Seus pedidos</CardTitle>
        </CardHeader>
        <CardContent>
          {orders.length === 0 ? (
            <p className="text-muted-foreground">Nenhum pedido ainda.</p>
          ) : (
            <ul aria-label="Pedidos" className="flex flex-col gap-2">
              {orders.map((order) => (
                <li key={order.id}>{brl.format(order.amountCents / 100)}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
