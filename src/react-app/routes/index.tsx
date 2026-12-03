import { useMutation } from "@tanstack/react-query";
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { authClient, sessionQuery } from "@/lib/session";

export const Route = createFileRoute("/")({
  beforeLoad: async ({ context }) => {
    if (await context.queryClient.query(sessionQuery))
      throw redirect({ to: "/meus-investimentos" });
  },
  component: Home,
});

function Home() {
  const router = useRouter();
  const { queryClient } = Route.useRouteContext();
  const login = useMutation({
    mutationFn: async (method: "passkey" | "anonymous" | "new-passkey") => {
      const { error } = await authClient.signIn[method === "passkey" ? "passkey" : "anonymous"]();
      if (error) throw new Error("Falha ao entrar.", { cause: error });
      if (method !== "new-passkey") return;
      // A new account is a fresh session that registers a passkey (better-auth's plugin requires a
      // session); the passkey then owns the account's wallet from creation.
      const added = await authClient.passkey.addPasskey();
      if (added.error) {
        await authClient.signOut();
        throw new Error("Falha ao criar o acesso.", { cause: added.error });
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
      await router.navigate({ to: "/meus-investimentos" });
    },
  });

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="page-title">Do Pix à cota em 60 segundos</h1>
        <p className="text-muted-foreground">Todos os dados, usuários e valores são fictícios.</p>
      </header>
      <Card>
        <CardContent className="flex flex-col gap-4 sm:px-6">
          <Button size="lg" disabled={login.isPending} onClick={() => login.mutate("anonymous")}>
            {login.isPending && login.variables === "anonymous" && <Spinner />}
            Entrar como demonstração
          </Button>
          <div className="flex flex-col gap-2 border-t pt-4">
            <p id="biometrics-help" className="flex flex-col gap-1 text-sm text-muted-foreground">
              <span>Use a biometria para entrar ou criar seu acesso.</span>
              <span>Você confirma cada compra e resgate à parte.</span>
            </p>
            <Button
              size="lg"
              variant="outline"
              disabled={login.isPending}
              aria-describedby="biometrics-help"
              onClick={() => login.mutate("passkey")}
            >
              {login.isPending && login.variables === "passkey" && <Spinner />}
              Entrar com biometria
            </Button>
            <Button
              size="lg"
              variant="outline"
              disabled={login.isPending}
              aria-describedby="biometrics-help"
              onClick={() => login.mutate("new-passkey")}
            >
              {login.isPending && login.variables === "new-passkey" && <Spinner />}
              Criar acesso com biometria
            </Button>
          </div>
          {login.isError && (
            <FieldError>
              {login.variables === "new-passkey"
                ? "Não foi possível cadastrar o acesso no seu aparelho. Tente novamente."
                : login.variables === "passkey"
                  ? "Não foi possível confirmar o acesso no seu aparelho. Tente novamente."
                  : "Não foi possível entrar agora. Tente novamente."}
            </FieldError>
          )}
        </CardContent>
      </Card>
    </>
  );
}
