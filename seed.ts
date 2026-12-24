import { readFileSync } from "node:fs";
import { pool, closeDatabase } from "./db";
import { databaseFailure } from "./infrastructure/database";
import { databaseUrl } from "./infrastructure/config";
import restaurants from "./data/restaurants.json";
import dishes from "./data/dishes.json";

try {
  databaseUrl(); // Refuse to seed an implicit local database.
  const schema = readFileSync("schema.sql", "utf8").replaceAll("create table", "create table if not exists");
  await pool.query(schema);
  await pool.query(
    `insert into restaurants (id,name,city,cuisine,rating,lat,lng,open_hours,is_open,price_band)
     select id,name,city,cuisine,rating,lat,lng,open_hours,is_open,price_band
     from jsonb_populate_recordset(null::restaurants, $1) on conflict (id) do nothing`,
    [JSON.stringify(restaurants)]); // description is not a column, so it is never stored
  await pool.query(
    `insert into dishes select * from jsonb_populate_recordset(null::dishes, $1) on conflict (id) do nothing`,
    [JSON.stringify(dishes.map((d) => ({ ...d, prep_min: d.prep_minutes, diet: d.veg_type, jain: d.jain_friendly, spice: d.spice_level })))]);
  console.log("Seeded", restaurants.length, "restaurants and", dishes.length, "dishes");
} catch(error) {
  console.error(JSON.stringify({event:"seed_failed",kind:databaseFailure(error)}));
  process.exitCode=1;
} finally {
  try { await closeDatabase(); }
  catch { console.error(JSON.stringify({event:"seed_shutdown_failed"})); process.exitCode=1; }
}
