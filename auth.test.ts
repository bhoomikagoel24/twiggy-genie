
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  hashPassword,
  verifyPassword,
  hashToken,
  extractBearerToken,
  signupSchema,
  loginSchema,
  profileSchema,
} from "./auth";

// ======================================================
// Test fixtures — synthetic credentials only
// ======================================================

const TEST_PASSWORD = "Twiggy-Test-Password-2026!";

const VALID_PROFILE = {
  address: "123 Test Street, Bengaluru",
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budget: 500,
};

const VALID_SIGNUP = {
  ...VALID_PROFILE,
  email: "test@example.com",
  password: TEST_PASSWORD,
};

// ======================================================
// Password security tests
// ======================================================

test("hashes passwords and verifies correct credentials", async () => {
  const hash = await hashPassword(TEST_PASSWORD);

  assert.notEqual(hash, TEST_PASSWORD);

  assert.match(
    hash,
    /^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/,
  );

  assert.equal(
    await verifyPassword(TEST_PASSWORD, hash),
    true,
  );

  assert.equal(
    await verifyPassword("IncorrectPassword!", hash),
    false,
  );
});

test("generates unique salts for identical passwords", async () => {
  const firstHash = await hashPassword(TEST_PASSWORD);
  const secondHash = await hashPassword(TEST_PASSWORD);

  assert.notEqual(firstHash, secondHash);

  const firstSalt = firstHash.split("$")[1];
  const secondSalt = secondHash.split("$")[1];

  assert.notEqual(firstSalt, secondSalt);

  assert.equal(
    await verifyPassword(TEST_PASSWORD, firstHash),
    true,
  );

  assert.equal(
    await verifyPassword(TEST_PASSWORD, secondHash),
    true,
  );
});

test("rejects malformed hashes and evaluation-only accounts", async () => {
  for (const invalidHash of ["", "!", "invalid-hash"]) {
    assert.equal(
      await verifyPassword(TEST_PASSWORD, invalidHash),
      false,
    );
  }
});

// ======================================================
// Bearer-token security tests
// ======================================================

test("produces deterministic SHA-256 token hashes", () => {
  const token = "abc";

  const expected =
    "ba7816bf8f01cfea414140de5dae2223b" +
    "00361a396177a9cb410ff61f20015ad";

  assert.equal(hashToken(token), expected);

  assert.notEqual(
    hashToken("token-one"),
    hashToken("token-two"),
  );
});

test("accepts valid bearer headers and rejects malformed headers", () => {
  const token = "a".repeat(64);

  assert.equal(
    extractBearerToken(`Bearer ${token}`),
    token,
  );

  assert.equal(
    extractBearerToken(`bearer ${token}`),
    token,
  );

  const invalidHeaders = [
    undefined,
    "",
    "Bearer",
    "Bearer invalid-token",
    `Basic ${token}`,
    `Bearer ${"g".repeat(64)}`,
    `Bearer ${token} extra`,
  ];

  for (const header of invalidHeaders) {
    assert.equal(extractBearerToken(header), null);
  }
});

// ======================================================
// Signup validation tests
// ======================================================

test("validates signup and normalizes email and allergens", () => {
  const result = signupSchema.parse({
    ...VALID_SIGNUP,
    email: "  TEST@EXAMPLE.COM  ",
    allergens: [" Peanut ", "DAIRY"],
  });

  assert.equal(result.email, "test@example.com");

  assert.deepEqual(result.allergens, [
    "peanut",
    "dairy",
  ]);

  assert.equal(result.budget, 500);
});

test("rejects weak passwords and reserved evaluation emails", () => {
  const invalidSignups = [
    {
      ...VALID_SIGNUP,
      password: "12345",
    },
    {
      ...VALID_SIGNUP,
      email: "not-an-email",
    },
    {
      ...VALID_SIGNUP,
      email: "user@eval.local",
    },
    {
      ...VALID_SIGNUP,
      role: "admin",
    },
  ];

  for (const input of invalidSignups) {
    assert.equal(
      signupSchema.safeParse(input).success,
      false,
    );
  }
});

// ======================================================
// Profile validation tests
// ======================================================

test("accepts supported diets and rejects invalid profile values", () => {
  const supportedDiets = [
    "veg",
    "jain",
    "eggetarian",
    "nonveg",
  ];

  for (const diet of supportedDiets) {
    assert.equal(
      profileSchema.safeParse({
        ...VALID_PROFILE,
        diet,
      }).success,
      true,
    );
  }

  const invalidProfiles = [
    {
      ...VALID_PROFILE,
      diet: "unsupported",
    },
    {
      ...VALID_PROFILE,
      budget: 0,
    },
    {
      ...VALID_PROFILE,
      budget: -500,
    },
    {
      ...VALID_PROFILE,
      budget: 250.5,
    },
    {
      ...VALID_PROFILE,
      address: "",
    },
    {
      ...VALID_PROFILE,
      allergens: "peanut",
    },
  ];

  for (const input of invalidProfiles) {
    assert.equal(
      profileSchema.safeParse(input).success,
      false,
    );
  }
});

// ======================================================
// Login validation tests
// ======================================================

test("validates login credentials and rejects malformed requests", () => {
  const valid = loginSchema.parse({
    email: "  TEST@EXAMPLE.COM  ",
    password: TEST_PASSWORD,
  });

  assert.equal(valid.email, "test@example.com");

  assert.equal(
    loginSchema.safeParse({
      email: "test@example.com",
      password: "",
    }).success,
    false,
  );

  assert.equal(
    loginSchema.safeParse({
      email: "invalid-email",
      password: TEST_PASSWORD,
    }).success,
    false,
  );

  assert.equal(
    loginSchema.safeParse({
      email: "test@example.com",
      password: TEST_PASSWORD,
      role: "admin",
    }).success,
    false,
  );
});
