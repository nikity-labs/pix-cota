import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { api, parse } from "@/lib/api";
import { brl, receivedSharesText } from "@/lib/fund-format";
import { z } from "zod";
import { fundName } from "../../shared/fund";
import { isTrustedPqcSigner, verifyPqcProof, type PqcProof } from "../../shared/pqc";

function pqcProofMatchesReceipt(
  proof: PqcProof,
  receiptId: string,
  receipt: { amountCents: number; sharePriceCents: number; shareTxHash: string },
) {
  try {
    const parsed = z
      .object({
        version: z.literal(1),
        kind: z.literal("subscription"),
        resourceId: z.string(),
        amountCents: z.number(),
        sharePriceCents: z.number(),
        shareTxHash: z.string(),
      })
      .safeParse(JSON.parse(proof.payload));
    if (!parsed.success) return false;
    const payload = parsed.data;
    return (
      payload.resourceId === receiptId &&
      payload.amountCents === receipt.amountCents &&
      payload.sharePriceCents === receipt.sharePriceCents &&
      payload.shareTxHash === receipt.shareTxHash
    );
  } catch {
    return false;
  }
}

export const Route = createFileRoute("/recibo/$id")({
  loader: async ({ params: { id } }) => {
    const response = await api.receipts[":id"].$get({ param: { id } });
    if (response.status === 404) throw notFound();
    const receipt = await parse(response);
    const pqcCryptographicallyValid = receipt.pqcProof
      ? (await verifyPqcProof(receipt.pqcProof)) &&
        pqcProofMatchesReceipt(receipt.pqcProof, id, receipt)
      : false;
    return {
      ...receipt,
      pqcCryptographicallyValid,
      pqcSignerTrusted:
        pqcCryptographicallyValid &&
        Boolean(receipt.pqcProof && isTrustedPqcSigner(receipt.pqcProof)),
    };
  },
  notFoundComponent: () => <h1 className="page-title">Comprovante não encontrado.</h1>,
  component: Receipt,
});

function Receipt() {
  const receipt = Route.useLoaderData();
  const { id } = Route.useParams();
  return (
    <>
      <h1 className="page-title">Comprovante da aplicação</h1>
      <Card>
        <CardHeader className="gap-2 sm:px-6">
          <StatusBadge success>Aplicação concluída</StatusBadge>
          <CardDescription>{fundName} · Pix simulado</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 sm:px-6">
          <div className="flex flex-col gap-1">
            <p className="text-2xl font-semibold tabular-nums">
              {brl.format(receipt.amountCents / 100)} pagos
            </p>
            <p className="text-muted-foreground">
              {receivedSharesText(receipt.amountCents / receipt.sharePriceCents)}
            </p>
          </div>
          <a
            className={buttonVariants({ size: "lg" })}
            href={`https://sepolia.basescan.org/tx/${receipt.shareTxHash}`}
          >
            Conferir no BaseScan
          </a>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="gap-2 sm:px-6">
          <StatusBadge data-testid="receipt-pqc-status" success={receipt.pqcSignerTrusted}>
            {!receipt.pqcProof
              ? "Prova indisponível"
              : !receipt.pqcCryptographicallyValid
                ? "Assinatura não confere"
                : receipt.pqcSignerTrusted
                  ? "Assinatura e origem verificadas"
                  : "Assinatura válida; origem não autenticada"}
          </StatusBadge>
          <CardDescription>
            {!receipt.pqcProof
              ? "Este recibo não inclui uma prova ML-DSA disponível para conferência."
              : !receipt.pqcCryptographicallyValid
                ? "A assinatura ou os dados exibidos no recibo não conferem com o conteúdo assinado."
                : receipt.pqcSignerTrusted
                  ? "Este navegador conferiu a assinatura dos dados exibidos e reconheceu o fingerprint da chave neste código."
                  : "Este navegador conferiu a assinatura dos dados exibidos, mas este código não reconhece o fingerprint da chave como confiável."}
          </CardDescription>
        </CardHeader>
        {receipt.pqcProof && (
          <CardContent className="text-sm sm:px-6">
            <details>
              <summary className="cursor-pointer font-medium">Ver prova técnica</summary>
              <dl className="mt-3 grid gap-2 text-muted-foreground">
                <div>
                  <dt className="font-medium text-foreground">Algoritmo pós-quântico</dt>
                  <dd>
                    {receipt.pqcProof.algorithm} · {receipt.pqcProof.standard}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-foreground">Assinado em</dt>
                  <dd>{new Date(receipt.pqcProof.signedAt).toLocaleString("pt-BR")}</dd>
                </div>
                <div>
                  <dt className="font-medium text-foreground">Fingerprint da chave pública</dt>
                  <dd className="break-all">{receipt.pqcProof.publicKeyFingerprint}</dd>
                </div>
                <div>
                  <dt className="font-medium text-foreground">Verificação</dt>
                  <dd>
                    {receipt.pqcCryptographicallyValid
                      ? "Assinatura ML-DSA válida para o payload e os dados mostrados acima."
                      : "A verificação local falhou: assinatura inválida ou dados diferentes do payload assinado."}{" "}
                    {receipt.pqcSignerTrusted
                      ? "O fingerprint também está fixado no código deste app."
                      : receipt.pqcCryptographicallyValid
                        ? "O fingerprint não está fixado no código deste app; a origem da chave não está autenticada."
                        : null}
                  </dd>
                </div>
              </dl>
            </details>
          </CardContent>
        )}
      </Card>
      <Link
        className={buttonVariants({ variant: "outline", size: "lg" })}
        to="/avaliadores"
        search={{ order: id }}
      >
        Para avaliadores
      </Link>
      <Link className={buttonVariants({ variant: "ghost", size: "lg" })} to="/">
        Voltar ao início
      </Link>
    </>
  );
}
