import React from "react";
import { render } from "@testing-library/react-native";
import { EmptyState, ErrorState, LoadingState } from "../src/components/common/States";

describe("common states", () => {
  it("renders loading", () => { expect(render(<LoadingState />).getByText("Chargement…")).toBeTruthy(); });
  it("renders HTTP error", () => { expect(render(<ErrorState error={{ status: 503, message: "original" }} />).getByText(/Circuit Breaker/)).toBeTruthy(); });
  it("renders empty state", () => { expect(render(<EmptyState title="Panier vide" action="Voir le catalogue" onAction={() => undefined} />).getByText("Panier vide")).toBeTruthy(); });
});
