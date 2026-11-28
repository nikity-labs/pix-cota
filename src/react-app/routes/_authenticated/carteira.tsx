import { queryOptions, useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { isHex, type Hex } from "viem";
import { z } from "zod";
import { parseResponse } from "hono/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { authClient } from "@/lib/session";
import { createPasskey, sendTestTransaction } from "@/lib/wallet";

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

      <PasskeyWalletSpike name={user.name} />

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

// Spike 1: a passkey-owned smart account sends one sponsored transaction on Base Sepolia.
// The credential lives in localStorage only for this spike; spike 2 moves it to better-auth's passkey.
const credentialKey = "spike-passkey";
const savedCredential = z.object({
  id: z.string(),
  publicKey: z.custom<Hex>((value) => typeof value === "string" && isHex(value)),
});

function readCredential() {
  try {
    const saved = localStorage.getItem(credentialKey);
    return saved ? savedCredential.parse(JSON.parse(saved)) : null;
  } catch {
    return null;
  }
}

function PasskeyWalletSpike({ name }: { name: string }) {
  const [credential, setCredential] = useState(readCredential);

  const create = useMutation({
    mutationFn: () => createPasskey(name),
    onSuccess: (created) => {
      const saved = { id: created.id, publicKey: created.publicKey };
      localStorage.setItem(credentialKey, JSON.stringify(saved));
      setCredential(saved);
    },
  });
  const send = useMutation({
    mutationFn: () => {
      if (!credential) throw new Error("Crie a passkey primeiro.");
      return sendTestTransaction(credential);
    },
  });
  const error = create.error ?? send.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Carteira on-chain (teste)</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Button variant="outline" disabled={create.isPending} onClick={() => create.mutate()}>
          {credential ? "Criar outra passkey" : "Criar passkey"}
        </Button>
        <Button disabled={!credential || send.isPending} onClick={() => send.mutate()}>
          {send.isPending ? "Enviando…" : "Enviar transação patrocinada"}
        </Button>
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
