import { formatPrice } from "../lib/format";
import type { Currency } from "../lib/types";

interface Props {
  amount: number;
  currency: Currency;
  // Both currencies of the same price, when a rate is stored. Null leaves only the original shown.
  chf: number | null;
  eur: number | null;
}

// The original amount first, then the other currency smaller and marked with ≈.
export function PriceAmount({ amount, currency, chf, eur }: Props) {
  const other = currency === "CHF" ? eur : chf;
  const otherCurrency: Currency = currency === "CHF" ? "EUR" : "CHF";
  return (
    <span className="price-amount">
      {formatPrice(amount, currency)}
      {other !== null ? (
        <span className="price-other">
          {" "}
          ≈ {formatPrice(other, otherCurrency)}
        </span>
      ) : null}
    </span>
  );
}
