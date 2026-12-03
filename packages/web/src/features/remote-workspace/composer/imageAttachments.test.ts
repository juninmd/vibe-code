import { describe, expect, it } from "vitest";
import { imageProblem, MAX_IMAGE_BYTES, withImageReferences } from "./imageAttachments";

describe("imageProblem", () => {
  it("accepts raster images only", () => {
    expect(imageProblem({ type: "image/png", size: 10 }, 0)).toBeNull();
    expect(imageProblem({ type: "image/svg+xml", size: 10 }, 0)).toBe("type");
    expect(imageProblem({ type: "text/html", size: 10 }, 0)).toBe("type");
  });
  it("enforces size and count", () => {
    expect(imageProblem({ type: "image/png", size: MAX_IMAGE_BYTES + 1 }, 0)).toBe("size");
    expect(imageProblem({ type: "image/png", size: 1 }, 4)).toBe("limit");
  });
});

describe("withImageReferences", () => {
  it("lists the paths after the text", () => {
    expect(withImageReferences("olha isto\n", [".vibe-code/attachments/a.png"])).toBe(
      "olha isto\n\nImagens anexadas (abra cada arquivo para vê-las):\n- .vibe-code/attachments/a.png"
    );
  });
  it("leaves text without images untouched", () => {
    expect(withImageReferences("oi", [])).toBe("oi");
  });
});
