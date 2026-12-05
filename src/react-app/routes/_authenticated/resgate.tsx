import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { api, parse } from "@/lib/api";
import { brl, sharesText } from "@/lib/fund-format";
import { redemptionOfferQuery, redemptionsQuery, redemptionStatus } from "@/lib/redemptions";
import { signRedemption } from "@/lib/sign-redemption";
import { dailyRedemptionLimitCents, fundName, unitsPerShare } from "../../../shared/fund";

export const Route = createFileRoute("/_authenticated/resgate")({
  validateSearch: ({ id }: Record<string, unknown>): { id?: string } =>
    typeof id === "string" ? { id } : {},
  component: Redemption,
});

function Redemption() {
  const { id } = Route.useSearch();
  return (
    <>
      {id ? <Receipt key={id} id={id} /> : <RedemptionForm />}
      {id && (
        <Link
          className={buttonVariants({ variant: "outline", size: "lg" })}
          to="/avaliadores"
          search={{ redemption: id }}
        >
          Para avaliadores
        </Link>
      )}
      <Link className={buttonVariants({ variant: "ghost", size: "lg" })} to="/meus-investimentos">
        Voltar aos meus investimentos
      </Link>
    </>
  );
}

function RedemptionForm() {
  const navigate = Route.useNavigate();
  const { queryClient, user } = Route.useRouteContext();
  const [inputCents, setInputCents] = useState(0);
  const [review, setReview] = useState<{
    id: string;
    amountCents: number;
    units: number;
    priceCents: number;
    destination: string;
  } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const offer = useQuery(redemptionOfferQuery);
  const prepare = useMutation({
    mutationFn: ({ id, units, priceCents }: NonNullable<typeof review>) =>
      parse(api.redemptions.prepare.$post({ json: { id, units, priceCents } })),
  });
  const confirm = useMutation({
    mutationFn: async (prepared: NonNullable<typeof prepare.data>) => {
      let signature: string | undefined;
      if (prepared.authorization) {
        try {
          signature = await signRedemption(
            prepared.authorization.challenge,
            prepared.authorization.credentialId,
          );
        } catch {
          throw new Error("O aparelho não confirmou o resgate. Tente autorizar novamente.");
        }
      }
      return parse(
        api.redemptions[":id"].authorize.$post({
          param: { id: prepared.id },
          json: signature ? { signature } : {},
        }),
      );
    },
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: redemptionsQuery.queryKey });
      await navigate({ search: { id }, replace: true });
    },
  });
  const current = offer.data;
  const price = BigInt(current?.priceCents ?? 1);
  const scaledUnits = BigInt(inputCents) * BigInt(unitsPerShare);
  const units = Number(scaledUnits / price);
  const exact = scaledUnits % price === BigInt(0);
  const balanceCents = Number((BigInt(current?.units ?? 0) * price) / BigInt(unitsPerShare));
  const limited = (current?.remainingCents ?? Infinity) < balanceCents;
  const availableCents = Math.min(balanceCents, current?.remainingCents ?? Infinity);
  return (
    <>
      <h1 className="page-title">{review ? "Revise o resgate" : "Resgatar cotas"}</h1>
      <Card>
        <CardHeader className="sm:px-6">
          <CardTitle>{fundName}</CardTitle>
          {current && !review && (
            <CardDescription>{brl.format(current.priceCents / 100)} por cota</CardDescription>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4 sm:px-6">
          {offer.isPending && (
            <p className="flex items-center gap-2 text-muted-foreground" role="status">
              <Spinner />
              Consultando cotas disponíveis…
            </p>
          )}
          {offer.isError && <FieldError>{offer.error.message}</FieldError>}
          {offer.isSuccess && !current?.units && (
            <p>Você não tem cotas disponíveis para resgate.</p>
          )}
          {current &&
            (review || current.units > 0) &&
            (!review ? (
              <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (
                    !exact ||
                    !Number.isSafeInteger(units) ||
                    units <= 0 ||
                    units > current.units ||
                    inputCents > availableCents
                  ) {
                    setInvalid(true);
                    return;
                  }
                  const quote = {
                    id: crypto.randomUUID(),
                    amountCents: inputCents,
                    units,
                    priceCents: current.priceCents,
                    destination: current.destination,
                  };
                  setReview(quote);
                  prepare.mutate(quote);
                }}
              >
                <p>
                  Disponível para resgate{limited && " hoje"} · {brl.format(availableCents / 100)}
                </p>
                {limited && (
                  <p className="text-sm text-muted-foreground">
                    Por segurança, o limite de resgate é de{" "}
                    {brl.format(dailyRedemptionLimitCents / 100)} por dia.
                  </p>
                )}
                <Field data-invalid={invalid || undefined}>
                  <FieldLabel htmlFor="redemption-amount">Quanto você quer resgatar?</FieldLabel>
                  <Input
                    id="redemption-amount"
                    inputMode="numeric"
                    placeholder={brl.format(0)}
                    value={inputCents === 0 ? "" : brl.format(inputCents / 100)}
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? "redemption-amount-error" : undefined}
                    onChange={(event) => {
                      const cents = Number(event.target.value.replace(/\D/g, ""));
                      if (!Number.isSafeInteger(cents)) return;
                      setInputCents(cents);
                      setInvalid(false);
                    }}
                  />
                  {invalid && (
                    <FieldError id="redemption-amount-error">
                      {availableCents === 0
                        ? "Você já chegou ao limite de resgate de hoje. Tente amanhã."
                        : inputCents > 0 && inputCents <= availableCents && !exact
                          ? "Escolha um valor que corresponda a uma quantidade válida de cotas."
                          : `Informe um valor de R$ 0,01 a ${brl.format(availableCents / 100)}.`}
                    </FieldError>
                  )}
                </Field>
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {inputCents > 0 && inputCents <= availableCents && exact
                    ? `${sharesText(units / unitsPerShare)} a resgatar`
                    : null}
                </p>
                <Button
                  size="lg"
                  variant="outline"
                  type="button"
                  onClick={() => {
                    setInputCents(availableCents);
                    setInvalid(false);
                  }}
                >
                  Resgatar tudo
                </Button>
                <Button size="lg" type="submit">
                  Revisar resgate
                </Button>
              </form>
            ) : (
              <>
                <p className="text-2xl font-semibold tabular-nums">
                  {brl.format(review.amountCents / 100)} a receber
                </p>
                <p>
                  {sharesText(review.units / unitsPerShare)} a {brl.format(review.priceCents / 100)}{" "}
                  por cota
                </p>
                <p>
                  O Pix simulado vai para a mesma conta usada na aplicação: {review.destination}.
                </p>
                <p className="text-muted-foreground">
                  {user.isAnonymous
                    ? "Ao confirmar, você autoriza o resgate demonstrativo sem custo."
                    : "Use a biometria ou o código do aparelho para autorizar este resgate sem custo."}
                </p>
                {prepare.error && <FieldError>{prepare.error.message}</FieldError>}
                {confirm.error && <FieldError>{confirm.error.message}</FieldError>}
                <Button
                  size="lg"
                  disabled={prepare.isPending || confirm.isPending}
                  onClick={() =>
                    prepare.data ? confirm.mutate(prepare.data) : prepare.mutate(review)
                  }
                >
                  {(prepare.isPending || confirm.isPending) && <Spinner />}
                  {prepare.isPending
                    ? "Preparando resgate…"
                    : confirm.isPending
                      ? "Aguardando autorização…"
                      : prepare.isError
                        ? "Tentar preparar novamente"
                        : "Autorizar resgate"}
                </Button>
                <Button
                  size="lg"
                  variant="ghost"
                  disabled={prepare.isPending || confirm.isPending}
                  onClick={() => {
                    confirm.reset();
                    prepare.reset();
                    setReview(null);
                    void offer.refetch();
                  }}
                >
                  Alterar valor
                </Button>
              </>
            ))}
        </CardContent>
      </Card>
    </>
  );
}

function Receipt({ id }: { id: string }) {
  const { queryClient } = Route.useRouteContext();
  const queryKey = ["redemption", id];
  const result = useQuery({
    queryKey,
    queryFn: () => parse(api.redemptions[":id"].$get({ param: { id } })),
    refetchInterval: ({ state }) =>
      state.data && !state.data.paidAt && !state.data.failed ? 2_000 : false,
    retry: false,
  });
  const retry = useMutation({
    mutationFn: () => parse(api.redemptions[":id"].authorize.$post({ param: { id }, json: {} })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: redemptionsQuery.queryKey });
    },
  });
  const receipt = result.data;
  return (
    <>
      <h1 className="page-title">
        {receipt?.paidAt ? "Comprovante do resgate" : "Acompanhe seu resgate"}
      </h1>
      <Card>
        <CardContent className="flex flex-col items-start gap-4 sm:px-6">
          {result.isPending && (
            <p className="flex items-center gap-2 text-muted-foreground" role="status">
              <Spinner />
              Consultando resgate…
            </p>
          )}
          {result.isError && <FieldError>{result.error.message}</FieldError>}
          {receipt && (
            <>
              <StatusBadge
                className="items-center gap-1.5"
                role="status"
                success={Boolean(receipt.paidAt)}
              >
                {!receipt.paidAt && !receipt.failed && !result.isError && <Spinner />}
                {redemptionStatus(receipt)}
              </StatusBadge>
              <p className="text-2xl font-semibold tabular-nums">
                {brl.format(receipt.amountCents / 100)}
              </p>
              <p>
                {sharesText(receipt.units / unitsPerShare)} no resgate · {fundName}
              </p>
              <p>Destino do Pix simulado · {receipt.destination}</p>
              {receipt.custodyPayout && (
                <p className="text-sm text-muted-foreground">
                  Origem do Pix simulado · {receipt.custodyPayout.origin} · Código do comprovante{" "}
                  {receipt.custodyPayout.endToEndId}
                </p>
              )}
              {receipt.rejected && (
                <p>
                  Este resgate foi rejeitado após a verificação. Confira o comprovante e o saldo
                  antes de criar um novo pedido.
                </p>
              )}
              {receipt.failed && receipt.rejected === null && (
                <p className="text-muted-foreground" role="status">
                  Não foi possível confirmar o status agora. Atualize a página para consultar
                  novamente.
                </p>
              )}
              {receipt.failed && receipt.rejected === false && (
                <>
                  <p className="text-muted-foreground">
                    Não foi possível concluir. Você pode tentar novamente com a mesma autorização.
                  </p>
                  <Button disabled={retry.isPending} onClick={() => retry.mutate()}>
                    {retry.isPending && <Spinner />}
                    {retry.isPending ? "Solicitando nova tentativa…" : "Tentar novamente"}
                  </Button>
                  {retry.error && <FieldError>{retry.error.message}</FieldError>}
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
