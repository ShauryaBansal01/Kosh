import "dotenv/config";
import { defineConfig } from "prisma/config";

// Defaulted so a fresh clone runs `db:reset` with no .env. Secrets never live here.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env["DATABASE_URL"] ?? "file:./dev.db" },
});
