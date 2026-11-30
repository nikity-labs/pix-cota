import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Outlet,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 p-5 sm:py-12 has-[[data-investments-overview]]:max-w-2xl has-[[data-investments-overview]]:p-4">
      <Outlet />
    </main>
  ),
  errorComponent: RootError,
  notFoundComponent: () => <p>Página não encontrada.</p>,
});

function RootError({ error }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 p-5 sm:py-12">
      <Card>
        <CardContent className="flex flex-col gap-4">
          <FieldError>
            Algo deu errado: {error instanceof Error ? error.message : String(error)}
          </FieldError>
          <Button size="lg" onClick={() => void router.invalidate()}>
            Tentar novamente
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
