# Shared API client

Copy the ASP.NET Core OpenAPI document to `openapi.json` at the mobile repository root, then run `npm run api:generate`. Orval generates Fetch functions and TanStack Query hooks in `generated/`. Both the input and generated code stay local. The shared API has no published schema yet.

Keep authentication and request customisation outside generated files. Connect an authenticated Fetch implementation before calling protected endpoints.
