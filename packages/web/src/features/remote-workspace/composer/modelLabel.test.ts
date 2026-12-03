import { describe, expect, it } from "vitest";
import { chipModelLabel, modelLabelFor } from "./modelLabel";

describe("modelLabelFor", () => {
  it("shows the open session's model when nothing was overridden", () => {
    expect(modelLabelFor({ sessionModel: "opencode-go/deepseek-v4.1-flash" })).toBe(
      "opencode-go/deepseek-v4.1-flash"
    );
  });

  it("prefers the override chosen for the next turn", () => {
    expect(
      modelLabelFor({
        sessionModel: "opencode-go/deepseek-v4.1-flash",
        nextModel: "opencode-go/glm-5",
      })
    ).toBe("opencode-go/glm-5");
  });

  it("uses the draft model before a session exists", () => {
    expect(modelLabelFor({ draftModel: "opencode-go/kimi-k3.1-pro" })).toBe(
      "opencode-go/kimi-k3.1-pro"
    );
    expect(modelLabelFor({})).toBe("Modelo padrão");
  });
});

describe("chipModelLabel", () => {
  it("keeps only the model id", () => {
    expect(chipModelLabel("opencode-go/deepseek-v4.1-flash")).toBe("deepseek-v4.1-flash");
    expect(chipModelLabel("Modelo padrão")).toBe("Modelo padrão");
  });
});
