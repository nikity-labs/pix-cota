import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Outlet,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    // Phone-width column: the app reads as a phone app, and still looks right on a judge's laptop.
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 p-4">
      <Outlet />
    </main>
  ),
  errorComponent: RootError,
  notFoundComponent: () => <p>Página não encontrada.</p>,
});

function RootError({ error }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-4">
      <p role="alert">Algo deu errado: {error instanceof Error ? error.message : String(error)}</p>
      <Button onClick={() => void router.invalidate()}>Tentar novamente</Button>
    </main>
  );
}
