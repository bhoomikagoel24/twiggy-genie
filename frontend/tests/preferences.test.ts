import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProfileModal } from "../src/components/ProfileModal";
import type { Profile } from "../src/types";

const profile: Profile = {
  id: "test", email: "test@example.com", city: "Bengaluru", address: null,
  lat: 0, lng: 0, diet: "veg", allergens: ["peanut"], budget: 500,
};

test("developer integration is opt-in within preferences and never renders credentials by default", () => {
  const html = renderToStaticMarkup(createElement(ProfileModal, {
    profile, token: "private-test-credential", busy: false, error: "",
    onSave: () => {}, onClose: () => {},
  }));
  assert.match(html, /Delivery preferences/);
  assert.match(html, /Save preferences/);
  assert.match(html, /Developer integration/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /private-test-credential|Reveal credential|MCP Inspector|Authorization header/);
});
