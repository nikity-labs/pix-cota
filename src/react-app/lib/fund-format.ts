export const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const quantity = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
const seconds = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

export function sharesText(shares: number) {
  return `${quantity.format(shares)} ${shares <= 1 ? "cota" : "cotas"}`;
}

export function receivedSharesText(shares: number) {
  return `${sharesText(shares)} ${shares <= 1 ? "recebida" : "recebidas"}`;
}

export const durationText = (milliseconds: number) => `${seconds.format(milliseconds / 1_000)} s`;
