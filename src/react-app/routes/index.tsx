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
    mutationFn: async (method: "passkey" | "anonymous") => {
      const { error } = await authClient.signIn[method]();
      if (error) throw new Error(error.message ?? "Falha ao entrar.");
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
      <Button
        size="lg"
        variant="outline"
        disabled={login.isPending}
        onClick={() => login.mutate("passkey")}
      >
        Entrar com passkey
      </Button>
      {login.error && <p role="alert">{login.error.message}</p>}
    </>
  );
}
