import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { api, parse } from "@/lib/api";
import { brl, sharesText } from "@/lib/fund-format";
import { authClient, sessionQuery } from "@/lib/session";
import { cn } from "@/lib/utils";
import { fundName, unitsPerShare } from "../../shared/fund";

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "medium",
});

function formatDuration(ms: number | null) {
  if (ms === null) return "—";
  return `${(ms / 1_000).toFixed(1).replace(".", ",")} s`;
}

function workflowText(
  workflowStatus:
    | { state: "not-created" }
    | { state: "unavailable" }
    | { state: "available"; status: string }
    | null,
) {
  if (!workflowStatus) return null;
  if (workflowStatus.state === "not-created") return "Workflow ainda não criado";
  if (workflowStatus.state === "unavailable") return "Workflow indisponível; tente atualizar";
  return `Workflow: ${workflowStatus.status}`;
}

export const Route = createFileRoute("/avaliadores")({
  validateSearch: ({ order, redemption }: Record<string, unknown>) => ({
    ...(typeof order === "string" ? { order } : {}),
    ...(typeof redemption === "string" ? { redemption } : {}),
  }),
  component: EvaluatorsPage,
});

function EvaluatorsPage() {
  const { queryClient } = Route.useRouteContext();
  const session = useQuery(sessionQuery);
  const demoLogin = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signIn.anonymous();
      if (error) throw new Error(error.message ?? "Falha ao iniciar a demonstração.");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey }),
  });

  if (session.isPending) {
    return (
      <p className="flex items-center gap-2 text-muted-foreground" role="status">
        <Spinner />
        Carregando painel…
      </p>
    );
  }

  if (!session.data) {
    return (
      <div data-investments-overview className="flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className="page-title">Para avaliadores</h1>
          <p className="text-muted-foreground">
            Inspecione transações, contratos, tempos da jornada e dispare ao vivo os três casos de
            falha do desafio D-8 fora das telas do investidor.
          </p>
        </header>
        <Card>
          <CardContent className="flex flex-col gap-4 sm:px-6">
            <p>Entre como demonstração para abrir uma sessão isolada e testar os cenários.</p>
            <Button size="lg" disabled={demoLogin.isPending} onClick={() => demoLogin.mutate()}>
              {demoLogin.isPending && <Spinner />}
              Entrar como demonstração
            </Button>
            {demoLogin.error && <FieldError>{demoLogin.error.message}</FieldError>}
          </CardContent>
        </Card>
        <Link className={buttonVariants({ variant: "ghost", size: "lg" })} to="/">
          Voltar ao início
        </Link>
      </div>
    );
  }

  if (session.data.user.isAnonymous !== true) {
    return (
      <div data-investments-overview className="flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className="page-title">Para avaliadores</h1>
          <p className="text-muted-foreground">
            O painel de falhas ao vivo só pode ser usado em uma sessão de demonstração isolada.
          </p>
        </header>
        <Card>
          <CardContent className="flex flex-col gap-4 sm:px-6">
            <p>
              Esta conta não é de demonstração. Saia e entre como demonstração para executar os
              cenários em uma sessão separada.
            </p>
            <Link className={buttonVariants({ variant: "outline", size: "lg" })} to="/">
              Voltar ao início
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <EvaluatorPanel key={session.data.user.id} userId={session.data.user.id} />;
}

function EvaluatorPanel({ userId }: { userId: string }) {
  const { queryClient } = Route.useRouteContext();
  const { order: highlightedOrder, redemption: highlightedRedemption } = Route.useSearch();
  const [lastOutcome, setLastOutcome] = useState<{
    title: string;
    orderId: string;
    message: string;
  } | null>(null);

  const summary = useQuery({
    queryKey: ["evaluator-summary", userId],
    queryFn: () => parse(api.evaluators.summary.$get()),
    refetchInterval: ({ state }) =>
      state.data?.orders.some((item) => item.pixPaidAt && !item.shareTxHash) ||
      state.data?.redemptions.some((item) => !item.paidAt && !item.failed)
        ? 2_000
        : false,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["evaluator-summary", userId] });

  const replayWebhook = useMutation({
    mutationFn: () =>
      parse(
        api.evaluators.failures["replay-webhook"].$post({
          json: highlightedOrder ? { orderId: highlightedOrder } : {},
        }),
      ),
    onSuccess: async (result) => {
      setLastOutcome({
        title: "Webhook repetido",
        orderId: result.orderId,
        message: result.message,
      });
      await refresh();
    },
  });

  const unconfirmedPayment = useMutation({
    mutationFn: () => parse(api.evaluators.failures["unconfirmed-payment"].$post()),
    onSuccess: async (result) => {
      setLastOutcome({
        title: "Pagamento não confirmado",
        orderId: result.orderId,
        message: result.message,
      });
      await refresh();
    },
  });

  const networkOutage = useMutation({
    mutationFn: () => parse(api.evaluators.failures["network-outage"].$post()),
    onSuccess: async (result) => {
      setLastOutcome({
        title: "Rede fora do ar",
        orderId: result.orderId,
        message: result.message,
      });
      await refresh();
    },
  });

  const busy = replayWebhook.isPending || unconfirmedPayment.isPending || networkOutage.isPending;
  const failureError = replayWebhook.error ?? unconfirmedPayment.error ?? networkOutage.error;
  const data = summary.data;

  return (
    <div
      data-investments-overview
      className="flex min-w-0 flex-col gap-6 px-1 py-2 sm:px-4 sm:py-6"
    >
      <header className="flex flex-col gap-2">
        <h1 className="page-title">Para avaliadores</h1>
        <p className="text-muted-foreground">
          Auditoria técnica fora das telas do investidor: carteira, contrato, tempos da jornada e
          casos de falha executados ao vivo.
        </p>
      </header>

      {summary.isPending && (
        <p className="flex items-center gap-2 text-muted-foreground" role="status">
          <Spinner />
          Consultando dados da sessão…
        </p>
      )}
      {summary.isError && <FieldError>{summary.error.message}</FieldError>}

      {data && (
        <>
          <Card>
            <CardHeader className="sm:px-6">
              <CardTitle>Infraestrutura da sessão</CardTitle>
              <CardDescription>{fundName} · Base Sepolia</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm sm:px-6">
              <div className="rounded-lg border bg-muted/40 p-3">
                <p className="font-medium">Camada híbrida pós-quântica</p>
                <p className="mt-1 text-muted-foreground">
                  A passkey continua WebAuthn P-256 para funcionar hoje no iPhone. Recibos e
                  auditorias recebem uma assinatura ML-DSA-65 (FIPS 204). O painel separa assinatura
                  válida de origem autenticada: a origem só é reconhecida quando o fingerprint da
                  chave está fixado no código deste app.
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="font-medium">Carteira inteligente do investidor</p>
                {data.wallet ? (
                  <a
                    className="break-all text-primary underline underline-offset-4"
                    href={data.wallet.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {data.wallet.address}
                  </a>
                ) : (
                  <p className="text-muted-foreground">
                    Será criada automaticamente em segundo plano na primeira emissão.
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <p className="font-medium">Contrato FundShare</p>
                {data.contract ? (
                  <a
                    className="break-all text-primary underline underline-offset-4"
                    href={data.contract.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {data.contract.address}
                  </a>
                ) : (
                  <p className="text-muted-foreground">
                    Emissor Base Sepolia não configurado neste ambiente.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="sm:px-6">
              <CardTitle>Casos de falha ao vivo</CardTitle>
              <CardDescription>
                Cada botão executa o fluxo real no servidor e registra o resultado abaixo.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 sm:px-6">
              <div className="grid gap-2 sm:grid-cols-3 [&>button]:min-w-0 [&>button]:py-2 [&>button]:whitespace-normal">
                <Button
                  size="lg"
                  variant="outline"
                  disabled={busy}
                  onClick={() => replayWebhook.mutate()}
                >
                  {replayWebhook.isPending && <Spinner />}
                  Reenviar webhook
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  disabled={busy}
                  onClick={() => unconfirmedPayment.mutate()}
                >
                  {unconfirmedPayment.isPending && <Spinner />}
                  Simular pagamento não confirmado
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  disabled={busy}
                  onClick={() => networkOutage.mutate()}
                >
                  {networkOutage.isPending && <Spinner />}
                  Simular rede fora do ar
                </Button>
              </div>
              {failureError && <FieldError>{failureError.message}</FieldError>}
              {lastOutcome && (
                <div
                  aria-live="polite"
                  className="flex flex-col gap-1 rounded-lg border bg-muted/50 p-3 text-sm"
                >
                  <p className="font-semibold">{lastOutcome.title}</p>
                  <p>{lastOutcome.message}</p>
                  <p className="text-xs text-muted-foreground">Pedido: {lastOutcome.orderId}</p>
                </div>
              )}
            </CardContent>
          </Card>

          <section aria-labelledby="evaluator-orders" className="flex flex-col gap-3">
            <h2 id="evaluator-orders" className="text-xl font-semibold tracking-tight">
              Compras e tempos da jornada ({data.orders.length})
            </h2>
            <p className="text-sm text-muted-foreground">
              O tempo registrado vai da criação da sessão até a emissão no servidor. A abertura do
              comprovante no navegador é medida à parte.
            </p>
            {data.orders.length === 0 ? (
              <p className="text-muted-foreground">Nenhuma compra registrada nesta sessão.</p>
            ) : (
              data.orders.map((order) => (
                <Card
                  key={order.id}
                  className={cn(highlightedOrder === order.id && "ring-2 ring-primary")}
                >
                  <CardHeader className="gap-2 sm:px-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="tabular-nums">
                        {brl.format(order.amountCents / 100)} ·{" "}
                        {sharesText(order.units / unitsPerShare)}
                      </CardTitle>
                      <StatusBadge success={Boolean(order.shareTxHash)}>
                        {order.shareTxHash
                          ? "Aplicação concluída"
                          : order.pixPaidAt
                            ? "Pix confirmado"
                            : "Aguardando pagamento"}
                      </StatusBadge>
                    </div>
                    <CardDescription>
                      Pedido {order.id}
                      {workflowText(order.workflowStatus)
                        ? ` · ${workflowText(order.workflowStatus)}`
                        : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3 text-sm sm:px-6">
                    <div className="flex flex-wrap gap-x-6 gap-y-1">
                      <p>
                        <strong>Tempo no servidor (sessão → emissão)</strong>{" "}
                        {formatDuration(order.totalDurationMs)}
                        {order.totalDurationMs !== null &&
                          (order.totalDurationMs < 60_000
                            ? " · Abaixo de 60 s"
                            : " · 60 s ou mais")}
                      </p>
                      <p>
                        <strong>Pix → emissão:</strong> {formatDuration(order.issuanceDurationMs)}
                      </p>
                    </div>
                    <ol className="flex flex-col gap-2 border-t pt-3">
                      {order.timeline.map((step) => (
                        <li
                          key={step.key}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{step.label}</span>
                            <StatusBadge success={step.actor === "automático"}>
                              {step.actor === "automático" ? "Automático" : "Sua decisão"}
                            </StatusBadge>
                          </div>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {step.at
                              ? dateTime.format(new Date(step.at))
                              : step.key === "sign-in"
                                ? "Não registrado"
                                : "Pendente"}
                            {step.elapsedSinceStartMs !== null
                              ? ` (+${formatDuration(step.elapsedSinceStartMs)})`
                              : ""}
                          </span>
                        </li>
                      ))}
                    </ol>
                    <div className="flex flex-wrap gap-4 border-t pt-2">
                      {order.explorerUrl && (
                        <a
                          className={cn(buttonVariants({ variant: "link", size: "sm" }), "px-0")}
                          href={order.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Transação no BaseScan
                        </a>
                      )}
                      {order.shareTxHash && (
                        <Link
                          className={cn(buttonVariants({ variant: "link", size: "sm" }), "px-0")}
                          to="/recibo/$id"
                          params={{ id: order.id }}
                        >
                          Recibo público
                        </Link>
                      )}
                    </div>
                    {order.pqc && (
                      <div className="border-t pt-2 text-xs text-muted-foreground">
                        <p>
                          <strong className="text-foreground">Selo pós-quântico:</strong>{" "}
                          {order.pqc.verified && order.pqc.trusted
                            ? "assinatura válida; chave reconhecida pelo código"
                            : order.pqc.verified
                              ? "assinatura válida; origem não autenticada pelo código"
                              : "assinatura inválida"}{" "}
                          · {order.pqc.algorithm}
                        </p>
                        <p className="mt-1 break-all">
                          Impressão da chave pública: {order.pqc.publicKeyFingerprint}
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))
            )}
          </section>

          <section aria-labelledby="evaluator-redemptions" className="flex flex-col gap-3">
            <h2 id="evaluator-redemptions" className="text-xl font-semibold tracking-tight">
              Resgates verificados ({data.redemptions.length})
            </h2>
            {data.redemptions.length === 0 ? (
              <p className="text-muted-foreground">Nenhum resgate autorizado nesta sessão.</p>
            ) : (
              data.redemptions.map((item) => (
                <Card
                  key={item.id}
                  className={cn(highlightedRedemption === item.id && "ring-2 ring-primary")}
                >
                  <CardHeader className="gap-2 sm:px-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="tabular-nums">
                        {brl.format(item.amountCents / 100)} ·{" "}
                        {sharesText(item.units / unitsPerShare)}
                      </CardTitle>
                      <StatusBadge success={Boolean(item.paidAt)}>
                        {item.paidAt
                          ? "Pix simulado enviado"
                          : item.failed
                            ? "Resgate interrompido"
                            : "Em verificação"}
                      </StatusBadge>
                    </div>
                    <CardDescription>
                      Resgate {item.id} · {item.destination}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2 text-sm sm:px-6">
                    <ol className="flex flex-col gap-2">
                      {item.timeline.map((step) => (
                        <li
                          key={step.key}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{step.label}</span>
                            <StatusBadge success={step.actor === "automático"}>
                              {step.actor === "automático" ? "Automático" : "Sua decisão"}
                            </StatusBadge>
                          </div>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {step.at ? dateTime.format(new Date(step.at)) : "Pendente"}
                          </span>
                        </li>
                      ))}
                    </ol>
                    {item.custodyPayout && (
                      <p className="border-t pt-2 text-xs text-muted-foreground">
                        <strong>Custódia simulada:</strong> {item.custodyPayout.custodyAccount} ·
                        Ordem {item.custodyPayout.endToEndId} · Bloco{" "}
                        {item.custodyPayout.eventBlock} · Cota validada:{" "}
                        {brl.format(item.custodyPayout.verifiedPriceCents / 100)}
                      </p>
                    )}
                    {item.auditTrail.length > 0 && (
                      <div className="flex flex-col gap-1.5 border-t pt-2">
                        <p className="text-xs font-medium">Trilha de auditoria do verificador</p>
                        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                          {item.auditTrail.map((entry) => (
                            <li
                              key={entry.id}
                              className="flex flex-wrap items-center justify-between gap-2"
                            >
                              <span>
                                <strong>{entry.status === "ok" ? "Validado" : "Recusado"}:</strong>{" "}
                                {entry.detail}
                              </span>
                              <span className="tabular-nums">
                                {dateTime.format(new Date(entry.createdAt))}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {item.explorerUrl && (
                      <a
                        className={cn(
                          buttonVariants({ variant: "link", size: "sm" }),
                          "self-start px-0",
                        )}
                        href={item.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Transação no BaseScan
                      </a>
                    )}
                    {item.pqc && (
                      <div className="border-t pt-2 text-xs text-muted-foreground">
                        <p>
                          <strong className="text-foreground">
                            Assinatura ML-DSA-65 da auditoria:
                          </strong>{" "}
                          {item.pqc.verified && item.pqc.trusted
                            ? "assinatura válida; chave reconhecida pelo código"
                            : item.pqc.verified
                              ? "assinatura válida; origem não autenticada pelo código"
                              : "assinatura inválida"}{" "}
                          · {item.pqc.algorithm}
                        </p>
                        <p className="mt-1 break-all">
                          Impressão da chave pública: {item.pqc.publicKeyFingerprint}
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))
            )}
          </section>
        </>
      )}

      <div className="flex flex-wrap gap-3">
        <Link className={buttonVariants({ size: "lg" })} to="/carteira" search={{}}>
          Nova compra de teste
        </Link>
        <Link
          className={buttonVariants({ variant: "ghost", size: "lg" })}
          to="/meus-investimentos"
          search={{}}
        >
          Voltar aos meus investimentos
        </Link>
      </div>
    </div>
  );
}
