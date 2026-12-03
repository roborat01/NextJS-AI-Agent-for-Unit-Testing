import { formatPrice } from "../lib/format-price";

export default function Home() {
  return (
    <main>
      <h1>Sample product</h1>
      <p>{formatPrice(1299)}</p>
    </main>
  );
}
