export const fundName = "Fundo Exemplo (fictício)";
export const sharePriceCents = 10_000;
export const unitsPerShare = 10_000;
export const maxInvestmentCents = 1_000_000;

export function pixBankAccount(account: string) {
  return `Banco Exemplo · conta •••• ${account.slice(-4).toUpperCase()}`;
}
