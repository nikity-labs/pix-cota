import { queryOptions, useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { parseResponse } from "hono/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { authClient } from "@/lib/session";
import { kernelAccount, sendTestTransaction, type StoredPasskey } from "@/lib/wallet";

const ordersQuery = queryOptions({
  queryKey: ["orders"],
  queryFn: () => parseResponse(api.orders.$get()),
});

// The wallet's owner: the account's passkey, stored by better-auth. Only one is ever added, since a
// second passkey would own a different Kernel address.
const passkeyQuery = queryOptions({
  queryKey: ["passkey"],
  queryFn: async (): Promise<StoredPasskey | null> => {
    const { data, error } = await authClient.passkey.listUserPasskeys();
    if (error) throw new Error(error.message ?? "Falha ao carregar a passkey.");
    return data[0] ?? null;
  },
});

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const Route = createFileRoute("/_authenticated/carteira")({
  loader: ({ context }) =>
    Promise.all([context.queryClient.query(ordersQuery), context.queryClient.query(passkeyQuery)]),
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

      <PasskeyWallet />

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

// The passkey that signs in also owns a Kernel smart account on Base Sepolia; Pimlico sponsors gas.
function PasskeyWallet() {
  const router = useRouter();
  const { queryClient } = Route.useRouteContext();
  const { data: passkey } = useSuspenseQuery(passkeyQuery);
  const address = useQuery({
    queryKey: ["wallet-address", passkey?.credentialID],
    queryFn: async () => (passkey ? (await kernelAccount(passkey)).address : null),
    enabled: passkey !== null,
    staleTime: Infinity,
  });

  const create = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.passkey.addPasskey();
      if (error) throw new Error(error.message ?? "Falha ao criar a passkey.");
    },
    // Registering renames the user too, so the session (and the header) refresh with the passkey.
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      await router.invalidate();
    },
  });
  const send = useMutation({
    mutationFn: () => {
      if (!passkey) throw new Error("Crie a passkey primeiro.");
      return sendTestTransaction(passkey);
    },
  });
  const error = create.error ?? address.error ?? send.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Carteira on-chain (teste)</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {passkey ? (
          <>
            <p className="break-all font-mono text-sm" aria-label="Endereço da carteira">
              {address.data ?? "Calculando endereço…"}
            </p>
            <Button disabled={send.isPending} onClick={() => send.mutate()}>
              {send.isPending ? "Enviando…" : "Enviar transação patrocinada"}
            </Button>
          </>
        ) : (
          <Button variant="outline" disabled={create.isPending} onClick={() => create.mutate()}>
            Criar carteira com passkey
          </Button>
        )}
        {send.data && (
          <a className="underline" href={`https://sepolia.basescan.org/tx/${send.data}`}>
            Ver transação no explorador
          </a>
        )}
        {error && <p role="alert">{error.message}</p>}
      </CardContent>
    </Card>
  );
}
