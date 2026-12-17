import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { apiRequest } from "../src/api/httpClient";
import { clearOrderIdempotencyKey } from "../src/api/idempotency";
import { sendClickstreamEvent } from "../src/api/clickstream";
import { OrderTrackingScreen } from "../src/screens/MoreScreens";
import { CheckoutScreen } from "../src/screens/orders/CheckoutScreen";
import { CartScreen } from "../src/screens/cart/CartScreen";

const mockCart = {
  items: [{
    product: {
      productId: 7,
      barcode: "123",
      name: "Produit",
      category: "Épicerie",
      priceCents: 500,
      status: "active",
    },
    quantity: 2,
    mode: "B2C",
  }],
  totalCents: 1000,
  clear: jest.fn(),
  pending: null as { id: number; signature: string } | null,
  unchanged: false,
  setPending: jest.fn(),
  settle: jest.fn(),
  put: jest.fn(),
  setQuantity: jest.fn(),
};
const mockNavigate = jest.fn();
const mockSendEvent = sendClickstreamEvent as jest.MockedFunction<typeof sendClickstreamEvent>;

jest.mock("../src/api/httpClient", () => ({ apiRequest: jest.fn() }));
jest.mock("../src/api/idempotency", () => ({
  clearOrderIdempotencyKey: jest.fn(),
  getOrCreateOrderIdempotencyKey: jest.fn().mockResolvedValue("stable-key"),
}));
jest.mock("../src/api/clickstream", () => ({ sendClickstreamEvent: jest.fn().mockResolvedValue(undefined) }));
jest.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false }, jest.fn()],
}));
jest.mock("../src/store/CartContext", () => ({
  ...jest.requireActual("../src/store/CartContext"),
  useCart: () => mockCart,
}));
jest.mock("../src/store/AuthContext", () => ({
  useAuth: () => ({
    tokenPair: {
      accessToken: "access",
      refreshToken: "refresh",
      role: "customer",
      roles: ["customer"],
    },
  }),
}));
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: mockNavigate, replace: mockNavigate }),
}));

describe("active mobile checkout flow", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCart.pending = null;
    mockCart.unchanged = false;
  });

  it("only starts checkout from the mounted cart and sends the clickstream event", async () => {
    const navigation = {
      getParent: () => ({ navigate: mockNavigate, replace: mockNavigate }),
      navigate: jest.fn(),
    };
    const screen = render(<CartScreen navigation={navigation as never} route={{} as never} />);

    fireEvent.press(screen.getByText("Commander"));

    expect(mockSendEvent).toHaveBeenCalledWith("CHECKOUT_STARTED");
    expect(mockNavigate).toHaveBeenCalledWith("Checkout");
  });

  it("keeps the cart and avoids a success state when the server returns PENDING", async () => {
    (apiRequest as jest.Mock).mockResolvedValue({ id: 21, status: "PENDING" });
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(screen.getByText(/commande n° 21 est encore en cours/)).toBeTruthy());
    expect(mockCart.clear).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalledWith("OrderTracking", { orderId: 21 });
    expect(clearOrderIdempotencyKey).not.toHaveBeenCalled();
  });

  it("keeps the cart full until the payment and opens the payment step", async () => {
    (apiRequest as jest.Mock).mockResolvedValue({ id: 22, status: "AWAITING_PAYMENT" });
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("OrderTracking", { orderId: 22 }));
    expect(mockCart.clear).not.toHaveBeenCalled();
    expect(mockCart.setPending).toHaveBeenCalledWith({ id: 22, signature: "7x2" });
    expect(clearOrderIdempotencyKey).toHaveBeenCalledWith(201);
  });

  it("opens the waiting order again when the cart has not changed", async () => {
    mockCart.pending = { id: 22, signature: "7x2" };
    mockCart.unchanged = true;
    (apiRequest as jest.Mock).mockResolvedValue({ status: "AWAITING_PAYMENT", items: [] });
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("OrderTracking", { orderId: 22 }));
    expect(apiRequest).toHaveBeenCalledTimes(1);      // aucune deuxième commande
  });

  it("cancels the waiting order before creating another one when the cart has changed", async () => {
    mockCart.pending = { id: 22, signature: "7x1" };
    (apiRequest as jest.Mock)
      .mockResolvedValueOnce({ status: "AWAITING_PAYMENT", items: [] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ id: 23, status: "AWAITING_PAYMENT" });
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("OrderTracking", { orderId: 23 }));
    expect((apiRequest as jest.Mock).mock.calls[1]).toEqual(["/orders/22/cancel", { method: "POST" }]);
  });

  it("removes the paid items from the cart once the order is paid", async () => {
    mockCart.pending = { id: 26, signature: "7x2" };
    const items = [{ product_id: 7, product_name: "Produit", quantity: 2, unit_price_cents: 500 }];
    (apiRequest as jest.Mock).mockResolvedValue({ id: 26, status: "PAID", total_cents: 1000, created_at: "2026-02-01T10:00:00Z", items });
    render(<OrderTrackingScreen navigation={{ navigate: mockNavigate } as never} route={{ params: { orderId: 26 } } as never} />);

    await waitFor(() => expect(mockCart.settle).toHaveBeenCalledWith(items));
  });

  it("keeps the cart when there is not enough stock", async () => {
    (apiRequest as jest.Mock).mockRejectedValue(Object.assign(new Error("refused"), { status: 409 }));
    const screen = render(<CheckoutScreen />);

    fireEvent.press(screen.getByText("Confirmer la commande"));

    await waitFor(() => expect(screen.getByText(/stock ou le catalogue a changé/)).toBeTruthy());
    expect(apiRequest).toHaveBeenCalledWith(
      "/orders",
      expect.objectContaining({
        body: JSON.stringify({ items: [{ product_id: 7, quantity: 2 }] }),
      }),
      "stable-key",
    );
    expect(mockCart.clear).not.toHaveBeenCalled();
    expect(clearOrderIdempotencyKey).toHaveBeenCalledWith(409);
  });

  it("renders the order details returned by the tracking API", async () => {
    (apiRequest as jest.Mock).mockResolvedValue({
      id: 24,
      status: "PAID",
      total_cents: 1299,
      created_at: "2026-02-01T10:00:00Z",
      items: [{ product_id: 9, product_name: "Article réel", quantity: 3, unit_price_cents: 433 }],
    });
    const screen = render(
      <OrderTrackingScreen
        navigation={{ navigate: mockNavigate } as never}
        route={{ params: { orderId: 24 } } as never}
      />,
    );

    await waitFor(() => expect(screen.getByText("Article réel")).toBeTruthy());
    expect(screen.getByText(/3 ×/)).toBeTruthy();
    expect(screen.getByText(/12,99/)).toBeTruthy();
    expect(apiRequest).toHaveBeenCalledWith("/orders/24");
  });

  const waiting = { id: 25, status: "AWAITING_PAYMENT", total_cents: 500, created_at: "2026-02-01T10:00:00Z", items: [] };
  const track = () => render(
    <OrderTrackingScreen navigation={{ navigate: mockNavigate } as never} route={{ params: { orderId: 25 } } as never} />,
  );

  it("shows a refused card and offers to order again", async () => {
    (apiRequest as jest.Mock)
      .mockResolvedValueOnce(waiting)
      .mockRejectedValueOnce(Object.assign(new Error("refused"), { status: 422 }))
      .mockResolvedValue({ ...waiting, status: "PAYMENT_FAILED", failure_reason: "SIMULATION_REFUSED" });
    const screen = track();

    fireEvent.press(await screen.findByText("Carte de test refusée"));
    fireEvent.press(screen.getByText(/^Payer/));

    await waitFor(() => expect(screen.getByText(/La banque a refusé la carte/)).toBeTruthy());
    expect(apiRequest).toHaveBeenCalledWith("/orders/25/payment", { method: "POST", body: JSON.stringify({ test_card: "refused" }) });
    expect(screen.getByText("Commander à nouveau")).toBeTruthy();
  });

  it("cancels an unpaid order", async () => {
    (apiRequest as jest.Mock)
      .mockResolvedValueOnce(waiting)
      .mockResolvedValueOnce({})
      .mockResolvedValue({ ...waiting, status: "CANCELLED", failure_reason: "CUSTOMER_CANCELLED" });
    const screen = track();

    fireEvent.press(await screen.findByText("Annuler la commande"));

    await waitFor(() => expect(screen.getByText("Vous avez annulé cette commande.")).toBeTruthy());
    expect(apiRequest).toHaveBeenCalledWith("/orders/25/cancel", { method: "POST" });
  });
});
