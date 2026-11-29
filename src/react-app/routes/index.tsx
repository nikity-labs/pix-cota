import { useMutation } from "@tanstack/react-query";
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { authClient, sessionQuery } from "@/lib/session";

export const Route = createFileRoute("/")({
  beforeLoad: async ({ context }) => {
    if (await context.queryClient.query(sessionQuery)) throw redirect({ to: "/carteira" });
  },
  component: Home,
});

function Home() {
  const router = useRouter();
  const { queryClient } = Route.useRouteContext();
  const login = useMutation({
    mutationFn: async (method: "passkey" | "anonymous" | "new-passkey") => {
      const { error } = await authClient.signIn[method === "passkey" ? "passkey" : "anonymous"]();
      if (error) throw new Error(error.message ?? "Falha ao entrar.");
      if (method !== "new-passkey") return;
      // A new account is a fresh session that registers a passkey (better-auth's plugin requires a
      // session); the passkey then owns the account's wallet from creation.
      const added = await authClient.passkey.addPasskey();
      if (added.error) {
        await authClient.signOut();
        throw new Error(added.error.message ?? "Falha ao criar a passkey.");
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
      await router.navigate({ to: "/carteira" });
    },
  });

  return (
    <>
      <h1 className="text-2xl font-semibold">Do Pix à cota em 60 segundos</h1>
      <p className="text-muted-foreground">Todos os dados, usuários e valores são fictícios.</p>
      <Button size="lg" disabled={login.isPending} onClick={() => login.mutate("anonymous")}>
        Entrar como demonstração
      </Button>
      <p id="passkey-help" className="text-muted-foreground text-sm">
        Use a biometria ou o código do seu aparelho para confirmar o acesso à sua conta.
      </p>
      <Button
        size="lg"
        variant="outline"
        disabled={login.isPending}
        aria-describedby="passkey-help"
        onClick={() => login.mutate("passkey")}
      >
        Entrar com passkey
      </Button>
      <Button
        size="lg"
        variant="ghost"
        disabled={login.isPending}
        aria-describedby="passkey-help"
        onClick={() => login.mutate("new-passkey")}
      >
        Criar conta com passkey
      </Button>
      {login.error && <p role="alert">{login.error.message}</p>}
    </>
  );
}
