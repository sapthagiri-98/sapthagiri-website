import { describe, it, expect } from "vitest";
import { classLabel } from "../../supabase/functions/mi-api/mi-engine";
import { classLabel as renderLabel } from "../../supabase/functions/mi-api/render";
describe("D-013 class labels", () => {
  it("numeric classes get a Class prefix; named classes do not", () => {
    for (const f of [classLabel, (c: string) => renderLabel(c)]) { expect(f("4")).toBe("Class 4"); expect(f("10")).toBe("Class 10"); expect(f("Nursery")).toBe("Nursery"); expect(f("LKG")).toBe("LKG"); expect(f("UKG")).toBe("UKG"); }
    expect(renderLabel("4", true)).toBe("Cl 4"); expect(renderLabel("Nursery", true)).toBe("Nursery");
  });
});
