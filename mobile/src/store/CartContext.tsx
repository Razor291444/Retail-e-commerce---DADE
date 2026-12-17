import React, { createContext, ReactNode, useCallback, useContext, useMemo, useState } from "react";
import type { CartItem, Product } from "../types/models";
import { calculateCartTotalCents } from "../utils/format";

type CartContextValue = { items: CartItem[]; mode: "B2C" | "B2B"; setMode: (mode: "B2C" | "B2B") => void; add: (product: Product, quantity?: number) => void; setQuantity: (productId: number, quantity: number) => void; clear: () => void; totalCents: number;
  /** Commande créée avec ce panier et pas encore payée. Le panier reste plein jusqu'au paiement. */
  pending: PendingOrder | null; setPending: (order: PendingOrder | null) => void;
  /** Vrai si le panier est toujours celui de la commande en attente. */
  unchanged: boolean;
  put: (product: Product, quantity: number) => void;
  settle: (lines: { product_id: number; quantity: number }[]) => void;
};
export interface PendingOrder { id: number; signature: string }
export const cartSignature = (items: CartItem[]) => items.map((item) => `${item.product.productId}x${item.quantity}`).sort().join(",");
const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [mode, setMode] = useState<"B2C" | "B2B">("B2C");
  const [pending, setPending] = useState<PendingOrder | null>(null);
  function add(product: Product, quantity = 1) {
    setItems((current) => {
      const existing = current.find((item) => item.product.productId === product.productId);
      const nextQuantity = (existing?.quantity ?? 0) + quantity;
      if (product.stockQuantity !== undefined && nextQuantity > product.stockQuantity) return current;
      return existing
        ? current.map((item) => item.product.productId === product.productId ? { ...item, product, quantity: nextQuantity, mode } : item)
        : [...current, { product, quantity, mode }];
    });
  }
  function setQuantity(productId: number, quantity: number) {
    setItems((current) => {
      const existing = current.find((item) => item.product.productId === productId);
      const bounded = existing?.product.stockQuantity === undefined
        ? quantity
        : Math.min(quantity, existing.product.stockQuantity);
      return bounded <= 0
        ? current.filter((item) => item.product.productId !== productId)
        : current.map((item) => item.product.productId === productId ? { ...item, quantity: bounded } : item);
    });
  }
  /** « Commander à nouveau » : remet la quantité commandée, sans l'ajouter à celle du panier. */
  function put(product: Product, quantity: number) {
    setItems((current) => current.some((item) => item.product.productId === product.productId)
      ? current.map((item) => item.product.productId === product.productId ? { ...item, quantity } : item)
      : [...current, { product, quantity, mode }]);
  }
  /** Commande payée : seuls les articles payés quittent le panier. */
  const settle = useCallback((lines: { product_id: number; quantity: number }[]) => {
    const paid = new Map(lines.map((line) => [line.product_id, line.quantity]));
    setItems((current) => current
      .map((item) => ({ ...item, quantity: item.quantity - (paid.get(item.product.productId) ?? 0) }))
      .filter((item) => item.quantity > 0));
    setPending(null);
  }, []);
  const unchanged = pending !== null && pending.signature === cartSignature(items);
  const totalCents = useMemo(() => calculateCartTotalCents(items), [items]);
  return <CartContext.Provider value={{ items, mode, setMode, add, setQuantity, clear: () => setItems([]), totalCents, pending, setPending, unchanged, put, settle }}>{children}</CartContext.Provider>;
}
export function useCart(): CartContextValue {
  const value = useContext(CartContext);
  if (!value) throw new Error("useCart must be used inside CartProvider");
  return value;
}
