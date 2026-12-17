import React from "react";
import { act, renderHook } from "@testing-library/react-native";
import { cartSignature, CartProvider, useCart } from "../src/store/CartContext";
import { normalizeServer } from "../src/config/environment";
import { internationalPhone } from "../src/utils/phone";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));

const product = (productId: number) => ({ productId, barcode: "", name: `Produit ${productId}`, category: "", priceCents: 100, status: "active" as const });
const open = () => renderHook(() => useCart(), { wrapper: ({ children }: { children: React.ReactNode }) => <CartProvider>{children}</CartProvider> });

describe("cart while an order waits for its payment", () => {
  it("stays full, notices a change, and only loses what was paid", () => {
    const { result } = open();
    act(() => { result.current.add(product(1), 2); result.current.add(product(2), 1); });
    act(() => result.current.setPending({ id: 9, signature: cartSignature(result.current.items) }));
    expect(result.current.unchanged).toBe(true);
    expect(result.current.items).toHaveLength(2);

    act(() => result.current.add(product(3), 1));
    expect(result.current.unchanged).toBe(false);

    act(() => result.current.settle([{ product_id: 1, quantity: 2 }, { product_id: 2, quantity: 1 }]));
    expect(result.current.items.map((item) => item.product.productId)).toEqual([3]);
    expect(result.current.pending).toBeNull();
  });

  it("does not double the quantities when ordering again", () => {
    const { result } = open();
    act(() => result.current.add(product(1), 2));
    act(() => result.current.put(product(1), 2));
    expect(result.current.items[0].quantity).toBe(2);
  });
});

describe("typed addresses and phone numbers", () => {
  it("accepts the usual French formats", () => {
    expect(internationalPhone("06 12 34 56 78")).toBe("+33612345678");
    expect(internationalPhone("+33 (0)6 12 34 56 78")).toBe("+33612345678");
    expect(internationalPhone("0033612345678")).toBe("+33612345678");
    expect(internationalPhone("12")).toBe("");
  });
  it("completes the server address", () => {
    expect(normalizeServer(" 192.168.1.20/ ")).toBe("http://192.168.1.20");
    expect(normalizeServer("https://zando.example")).toBe("https://zando.example");
    expect(normalizeServer("pas une adresse")).toBe("");
  });
});
