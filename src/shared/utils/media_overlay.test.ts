import { describe, expect, it } from "vitest";
import { media_overlay_key_action } from "./media_overlay";

describe("media_overlay", () => {
  it("closes the overlay on Escape regardless of navigation availability", () => {
    expect(media_overlay_key_action("Escape", false, false)).toBe("close");
    expect(media_overlay_key_action("Escape", true, true)).toBe("close");
  });

  it("navigates only when the requested direction is available", () => {
    expect(media_overlay_key_action("ArrowLeft", true, true)).toBe("prev");
    expect(media_overlay_key_action("ArrowRight", true, true)).toBe("next");
    expect(media_overlay_key_action("ArrowLeft", false, true)).toBeNull();
    expect(media_overlay_key_action("ArrowRight", true, false)).toBeNull();
  });

  it("ignores unrelated keys and empty navigation", () => {
    expect(media_overlay_key_action("Enter", true, true)).toBeNull();
    expect(media_overlay_key_action(" ", true, true)).toBeNull();
    expect(media_overlay_key_action("ArrowLeft", false, false)).toBeNull();
    expect(media_overlay_key_action("ArrowRight", false, false)).toBeNull();
  });
});
