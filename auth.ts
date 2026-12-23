
import {
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";

import type pg from "pg";
import { z } from "zod";

import { pool, tx } from "./db";
import { cityCentre } from "./catalog";
import type { User } from "./service";

// ======================================================
// Configuration
// ======================================================

const TOKEN_TTL_DAYS = 7;
const SALT_BYTES = 16;
const KEY_BYTES = 64;

const SCRYPT_OPTIONS = {
  N: 32768,
  r: 8,
  p: 3,
  maxmem: 64 * 1024 * 1024,
};

// ======================================================
// Validation schemas
// ======================================================

export const profileSchema = z.object({
  address: z.string().trim().min(5).max(300),

  city: z.string().trim().min(1).max(80),

  diet: z.enum([
    "veg",
    "jain",
    "eggetarian",
    "nonveg",
  ]),

  allergens: z
    .array(z.string().trim().toLowerCase().min(1).max(50))
    .max(20)
    .default([]),

  budget: z
    .number()
    .int()
    .positive()
    .max(100000)
    .default(500),
});

export const signupSchema = profileSchema
  .extend({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email()
      .max(254)
      .refine(
        (email) => !email.endsWith("@eval.local"),
        "Reserved email domain",
      ),

    password: z.string().min(12).max(128),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),

    password: z.string().min(1).max(128),
  })
  .strict();

// ======================================================
// Public user type
// ======================================================

export type AuthUser = User & {
  email: string;
};

// ======================================================
// Authentication errors
// ======================================================

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

// ======================================================
// Password hashing
// ======================================================

function deriveKey(
  password: string,
  salt: Buffer,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      KEY_BYTES,
      SCRYPT_OPTIONS,
      (error, key) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(key);
      },
    );
  });
}

export async function hashPassword(
  password: string,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await deriveKey(password, salt);

  return [
    "scrypt-v1",
    salt.toString("hex"),
    hash.toString("hex"),
  ].join("$");
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const match = /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(
    storedHash,
  );

  // Perform comparable hashing work even for invalid
  // accounts or evaluation-only users.
  const salt = match
    ? Buffer.from(match[1], "hex")
    : Buffer.alloc(SALT_BYTES);

  const expected = match
    ? Buffer.from(match[2], "hex")
    : Buffer.alloc(KEY_BYTES);

  const actual = await deriveKey(password, salt);

  const valid = timingSafeEqual(actual, expected);

  return match !== null && valid;
}

// ======================================================
// Bearer-token management
// ======================================================

export function hashToken(token: string): string {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

export async function issueToken(
  userId: string,
  db: pg.Pool | pg.PoolClient = pool,
): Promise<string> {
  const token = randomBytes(32).toString("hex");

  const expiresAt = new Date(
    Date.now() + TOKEN_TTL_DAYS * 86400000,
  );

  await db.query(
    `INSERT INTO api_tokens
      (token_hash, user_id, expires_at)
     VALUES ($1, $2, $3)`,
    [hashToken(token), userId, expiresAt],
  );

  return token;
}

export function extractBearerToken(
  authorization?: string,
): string | null {
  const match = authorization?.match(
    /^Bearer ([a-f0-9]{64})$/i,
  );

  return match?.[1] ?? null;
}

export async function authenticate(
  authorization?: string,
): Promise<AuthUser | null> {
  const token = extractBearerToken(authorization);

  if (!token) {
    return null;
  }

  const { rows } = await pool.query<AuthUser>(
    `SELECT
       u.id,
       u.email,
       u.address,
       u.city,
       u.lat,
       u.lng,
       u.diet,
       u.allergens,
       u.budget
     FROM api_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1
       AND t.expires_at > NOW()`,
    [hashToken(token)],
  );

  return rows[0] ?? null;
}

export async function revokeToken(
  authorization?: string,
): Promise<void> {
  const token = extractBearerToken(authorization);

  if (!token) return;

  await pool.query(
    `DELETE FROM api_tokens
     WHERE token_hash = $1`,
    [hashToken(token)],
  );
}

// ======================================================
// User registration
// ======================================================

export async function registerAccount(input: unknown) {
  const data = signupSchema.parse(input);

  let coordinates: [number, number];

  try {
    coordinates = cityCentre(data.city);
  } catch {
    throw new AuthError("Unsupported delivery city", 400);
  }

  const [lat, lng] = coordinates;
  const passwordHash = await hashPassword(data.password);

  try {
    return await tx(async (client) => {
      const { rows } = await client.query<AuthUser>(
        `INSERT INTO users
          (
            email,
            password_hash,
            address,
            city,
            lat,
            lng,
            diet,
            allergens,
            budget
          )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING
           id, email, address, city, lat, lng,
           diet, allergens, budget`,
        [
          data.email,
          passwordHash,
          data.address,
          data.city,
          lat,
          lng,
          data.diet,
          [...new Set(data.allergens)],
          data.budget,
        ],
      );

      const user = rows[0];

      const token = await issueToken(user.id, client);

      return {
        user,
        token,
      };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new AuthError("Email is already registered", 409);
    }

    throw error;
  }
}

// ======================================================
// User login
// ======================================================

export async function loginAccount(input: unknown) {
  const data = loginSchema.parse(input);

  const { rows } = await pool.query<
    AuthUser & { password_hash: string }
  >(
    `SELECT
       id, email, password_hash, address, city,
       lat, lng, diet, allergens, budget
     FROM users
     WHERE email = $1`,
    [data.email],
  );

  const account = rows[0];

  const valid = await verifyPassword(
    data.password,
    account?.password_hash ?? "",
  );

  if (!account || !valid) {
    throw new AuthError("Invalid email or password", 401);
  }

  const { password_hash, ...user } = account;

  const token = await issueToken(user.id);

  return {
    user,
    token,
  };
}
