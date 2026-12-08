import { describe, expect, it } from "vitest";
import { formatPrice } from "./format-price";

describe("formatPrice", () => {
  it("formats 1,234 cents as $12.34", () => {
    expect(formatPrice(1234)).toBe("$12.34");
  });

  it("formats zero cents as $0.00", () => {
    expect(formatPrice(0)).toBe("$0.00");
  });
});
