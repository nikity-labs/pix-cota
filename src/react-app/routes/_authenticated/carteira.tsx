import { noop, queryOptions, useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api, parse } from "@/lib/api";
import { authClient } from "@/lib/session";
import { sendTestTransaction } from "@/lib/wallet";
import type { StoredPasskey } from "../../../shared/kernel";

const ordersQuery = queryOptions({
  queryKey: ["orders"],
  queryFn: () => parse(api.orders.$get()),
});

const walletQuery = queryOptions({
  queryKey: ["wallet"],
  queryFn: () => parse(api.wallet.$get()),
});

// The account's passkey, stored by better-auth: a passkey account has exactly one, its wallet's owner.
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
  // Only orders gate the page. The wallet loads in the background (router-query's fire-and-forget),
  // so a failing wallet or RPC breaks its own card, never "Criar pedido".
  loader: ({ context }) => {
    void context.queryClient.query(walletQuery).catch(noop);
    void context.queryClient.query(passkeyQuery).catch(noop);
    return context.queryClient.query(ordersQuery);
  },
  component: Wallet,
});

function Wallet() {
  const router = useRouter();
  const { queryClient, user } = Route.useRouteContext();
  const { data: orders } = useSuspenseQuery(ordersQuery);

  const createOrder = useMutation({
    mutationFn: () => parse(api.orders.$post({ json: { amountCents: 10_000 } })),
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

      <WalletCard />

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

// A Kernel smart account on Base Sepolia, gas sponsored by Pimlico: a demo account's is signed by its
// own key on our server, a passkey account's by the passkey (in this browser).
function WalletCard() {
  const { data: wallet, error } = useQuery(walletQuery);
  const { data: passkey } = useQuery(passkeyQuery);
  const send = useMutation({
    mutationFn: async () => {
      if (wallet?.owner === "demo")
        return (await parse(api.wallet["test-transaction"].$post())).hash;
      if (!wallet || !passkey) throw new Error("Passkey não encontrada.");
      return sendTestTransaction(passkey, wallet.address);
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Carteira on-chain (teste)</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {!wallet ? (
          error ? (
            <p role="alert">{error.message}</p>
          ) : (
            <p className="text-muted-foreground">Carregando carteira…</p>
          )
        ) : (
          <>
            <p className="break-all font-mono text-sm" aria-label="Endereço da carteira">
              {wallet.address}
            </p>
            <p className="text-muted-foreground text-sm">
              {wallet.owner === "demo"
                ? "Assinada pelo servidor (demonstração)."
                : "Assinada pela sua passkey."}
            </p>
            <Button disabled={send.isPending} onClick={() => send.mutate()}>
              {send.isPending ? "Enviando…" : "Enviar transação patrocinada"}
            </Button>
            {send.data && (
              <a className="underline" href={`https://sepolia.basescan.org/tx/${send.data}`}>
                Ver transação no explorador
              </a>
            )}
            {send.error && <p role="alert">{send.error.message}</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
