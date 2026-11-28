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
  const demoLogin = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signIn.anonymous();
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
      <Button size="lg" disabled={demoLogin.isPending} onClick={() => demoLogin.mutate()}>
        Entrar como demonstração
      </Button>
      {demoLogin.error && <p role="alert">{demoLogin.error.message}</p>}
    </>
  );
}
