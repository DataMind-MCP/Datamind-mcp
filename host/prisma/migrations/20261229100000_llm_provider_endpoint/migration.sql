-- Custom endpoint of an admin-managed AI provider configuration (anthropic only):
-- an Anthropic-format gateway origin and how the key is sent. Additive and
-- nullable: existing rows keep NULL (the provider's own API) and their sealed
-- keys keep the same AAD. The checks are hand-written (Prisma cannot model them).
ALTER TABLE "llm_provider_configs" ADD COLUMN "base_url" VARCHAR(200);
ALTER TABLE "llm_provider_configs" ADD COLUMN "auth_scheme" VARCHAR(16);

ALTER TABLE "llm_provider_configs" ADD CONSTRAINT "llm_endpoint_parts" CHECK (
  ("base_url" IS NULL AND "auth_scheme" IS NULL)
  OR ("base_url" IS NOT NULL AND "auth_scheme" IS NOT NULL
      AND "provider" = 'anthropic'
      AND "base_url" ~ '^https://[^/?#@[:space:]]+$'
      AND "auth_scheme" IN ('x-api-key', 'bearer'))
);
