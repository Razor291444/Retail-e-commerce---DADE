import React from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { Button } from "../src/components/common/Button";
import { EmptyState, ErrorState, LoadingState } from "../src/components/common/States";
import { StatusBadge } from "../src/components/common/StatusBadge";
import { TextField } from "../src/components/common/TextField";

describe("common states", () => {
  it("renders loading", () => { expect(render(<LoadingState />).getByText("Chargement…")).toBeTruthy(); });
  it("renders HTTP error", () => { expect(render(<ErrorState error={{ status: 503, message: "original" }} />).getByText(/Circuit Breaker/)).toBeTruthy(); });
  it("renders empty state", () => { expect(render(<EmptyState title="Panier vide" action="Voir le catalogue" onAction={() => undefined} />).getByText("Panier vide")).toBeTruthy(); });
  it("keeps a loading action disabled and exposes the busy state", () => {
    const onPress = jest.fn();
    const button = render(<Button label="Valider" loading onPress={onPress} />).getByRole("button");
    expect(button.props.accessibilityState).toEqual({ busy: true, disabled: true });
    fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
  it("maps API statuses to readable labels", () => {
    expect(render(<StatusBadge status="PAYMENT_FAILED" />).getByText("Paiement refusé")).toBeTruthy();
  });
  it("announces field errors with the input label", () => {
    const input = render(<TextField label="Email" value="" error="Adresse invalide" />).getByLabelText("Email");
    expect(input.props.accessibilityHint).toBe("Adresse invalide");
  });
});
