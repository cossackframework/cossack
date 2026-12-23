import { databaseSeeder } from "./database.seeder.js";

// Seeders run in this order.
export const seeders = [databaseSeeder] as const;

export { databaseSeeder };
