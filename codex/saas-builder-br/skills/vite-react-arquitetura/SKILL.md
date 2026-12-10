---
name: vite-react-arquitetura
description: "Estrutura de pastas + arquivos canônicos para iniciar um novo SaaS Vite + React + TypeScript multi-tenant no Padrão SaaS. Use ao bootstrar projeto novo do zero, ou ao avaliar se um projeto existente segue a arquitetura padrão. Gera scaffold completo de src/, configs (vite, tailwind, tsconfig), e arquivos críticos (client Supabase único, adapter api.ts por módulo, env validado com Zod, query client, router com a empresa ativa em /app/[empresa])."
---

# Vite + React + TypeScript — arquitetura canônica para SaaS multi-tenant

## Quando usar

- Bootstrapping de SaaS novo do zero
- Auditando projeto existente para identificar desvios da arquitetura padrão
- Refatorando projeto que cresceu sem estrutura definida

## Estrutura de pastas obrigatória

```
<projeto>/
├── public/                          # estáticos (favicon, robots.txt)
├── src/
│   ├── app/
│   │   ├── router.tsx               # createBrowserRouter + guards
│   │   ├── providers.tsx            # QueryClient + Auth + Theme
│   │   ├── root-layout.tsx          # AppShell (sidebar + header)
│   │   └── error-boundary.tsx
│   ├── features/                    # 1 pasta por módulo do projeto
│   │   ├── auth/api.ts              # sessão e login (adapter de auth)
│   │   ├── empresa/                 # api.ts, use-active-company.ts, company-layout.tsx, seletor
│   │   └── <modulo>/
│   │       ├── pages/               # rotas (lazy, exportam `Component`)
│   │       ├── components/          # componentes do módulo
│   │       ├── hooks/               # useBills, usePayBill — chamam o api.ts
│   │       ├── api.ts               # ADAPTER: único arquivo do módulo que importa o cliente Supabase
│   │       └── types.ts
│   ├── components/
│   │   ├── ui/                      # primitives (Button, Input, Dialog) — design-ux povoa
│   │   └── shared/                  # cross-feature (CompanySwitcher, Avatar)
│   ├── lib/
│   │   ├── supabase/
│   │   │   ├── client.ts            # ÚNICO createClient
│   │   │   └── types.ts             # gerado: supabase gen types typescript
│   │   ├── query/
│   │   │   ├── client.ts            # QueryClient + defaults
│   │   │   └── keys.ts              # factory hierárquica com tenant
│   │   ├── env.ts                   # Zod schema das VITE_*
│   │   ├── cn.ts                    # twMerge + clsx
│   │   └── format.ts                # date, currency BR
│   ├── stores/                      # Zustand (UI global apenas)
│   │   ├── ui-store.ts
│   │   └── theme-store.ts
│   ├── styles/
│   │   ├── tokens.css               # CSS vars light + dark
│   │   └── globals.css              # @tailwind + reset
│   ├── types/
│   │   └── domain.ts                # tipos compartilhados
│   ├── App.tsx
│   ├── main.tsx
│   └── vite-env.d.ts
├── tests/                           # qa-testes detalha
├── supabase/                        # backend-supabase + db-schema-designer
│   ├── migrations/
│   ├── functions/
│   └── config.toml
├── .env.example                     # template (sem valores)
├── .env.local                       # local dev (no .gitignore!)
├── .gitignore
├── eslint.config.js
├── index.html
├── package.json
├── postcss.config.js
├── tailwind.config.ts
├── tsconfig.json
├── tsconfig.node.json
├── vercel.json                      # ou wrangler.jsonc + public/_headers; devops-ci configura
└── vite.config.ts
```

## Arquivos críticos — conteúdo canônico

### `package.json` — dependências mínimas

Versões conferidas com `npm audit` em 24/10/2026: 0 critical/high. Sobram 3 moderate do Tailwind 3 em ferramenta de build (`postcss-selector-parser`), cuja correção é o Tailwind 4 (major, fica como decisão; ver `$saas-shield-br:dependency-audit`). Antes de criar o projeto, rode o `deps-audit.mjs` de novo: versões envelhecem.

```json
{
  "name": "<projeto>",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22.12" },
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "lint": "eslint .",
    "typecheck": "tsc --noEmit",
    "test": "vitest",
    "test:e2e": "playwright test"
  },
  "dependencies": {
    "@hookform/resolvers": "^5.9.2",
    "@radix-ui/react-dialog": "^1.1.0",
    "@radix-ui/react-slot": "^1.1.0",
    "@supabase/supabase-js": "^2.45.0",
    "@tanstack/react-query": "^5.59.0",
    "@tanstack/react-query-devtools": "^5.59.0",
    "class-variance-authority": "^0.7.0",
    "clsx": "^2.1.1",
    "lucide-react": "^0.460.0",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-hook-form": "^7.53.0",
    "react-router-dom": "^7.18.4",
    "tailwind-merge": "^2.5.4",
    "zod": "^4.6.7",
    "zustand": "^5.0.0"
  },
  "devDependencies": {
    "@playwright/test": "^1.48.0",
    "@tailwindcss/forms": "^0.5.9",
    "@testing-library/jest-dom": "^6.6.0",
    "@testing-library/react": "^16.0.1",
    "@testing-library/user-event": "^14.5.2",
    "@types/react": "^18.3.12",
    "@types/react-dom": "^18.3.1",
    "@typescript-eslint/eslint-plugin": "^8.0.0",
    "@vitejs/plugin-react": "^6.1.2",
    "autoprefixer": "^10.4.20",
    "eslint": "^9.39.5",
    "eslint-plugin-react": "^7.37.2",
    "eslint-plugin-react-hooks": "^5.0.0",
    "jsdom": "^25.0.1",
    "msw": "^2.6.0",
    "postcss": "^8.5.31",
    "tailwindcss": "^3.4.19",
    "typescript": "^5.9.3",
    "vite": "^8.3.5",
    "vitest": "^5.0.5"
  }
}
```

### `tsconfig.json` — strict + paths

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "baseUrl": ".",
    "paths": { "@/*": ["src/*"] }
  },
  "include": ["src", "tests"],
  "references": [{ "path": "./tsconfig.node.json" }]
}
```

### `.env.example` (template público)

```bash
# Frontend (vai pro bundle — VITE_ prefix obrigatório)
VITE_SUPABASE_URL=https://xxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...
VITE_APP_NAME=Meu SaaS

# Edge Functions (NUNCA aqui, usa supabase secrets set)
# OPENAI_API_KEY=
# ANTHROPIC_API_KEY=
```

### `.gitignore` — mínimo

```
node_modules
dist
dist-ssr
*.local
.env
.env.local
.env.*.local

# Vercel
.vercel

# Cloudflare (Wrangler): estado local e segredos de dev
.wrangler
.dev.vars*
!.dev.vars.example

# Supabase
supabase/.branches
supabase/.temp

# Tests e editor
coverage
playwright-report
test-results
.vscode/*
!.vscode/extensions.json
.idea
```

### `src/lib/supabase/client.ts` — único cliente do app

```ts
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { env } from "@/lib/env";

export const supabase = createClient<Database>(
  env.VITE_SUPABASE_URL,
  env.VITE_SUPABASE_ANON_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);
```

**Regra**: nenhum outro arquivo cria cliente Supabase, e só `src/features/*/api.ts` importa este. Fora deles, tipos do banco entram com `import type { Tables } from "@/lib/supabase/types"`. Só `@supabase/supabase-js`: os pacotes `auth-helpers` estão descontinuados.

### `src/lib/env.ts` — env validado com Zod

```ts
import { z } from "zod";

const schema = z.object({
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_ANON_KEY: z.string().min(20),
  VITE_APP_NAME: z.string().default("App"),
});

export const env = schema.parse(import.meta.env);
```

Toda variável de frontend tem prefixo `VITE_`. **Nunca** `VITE_SUPABASE_SERVICE_ROLE_KEY` ou similar — service role só vive em Edge Function.

### `src/features/auth/api.ts` — adapter de auth

```ts
import { supabase } from "@/lib/supabase/client";

export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

export function onSignedOut(cb: () => void): () => void {
  const { data } = supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") cb();
  });
  return () => data.subscription.unsubscribe();
}
```

### `src/app/providers.tsx`

```tsx
import { useEffect, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { queryClient } from "@/lib/query/client";
import { onSignedOut } from "@/features/auth/api";

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => onSignedOut(() => queryClient.clear()), []); // logout descarta todo o cache privado
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {import.meta.env.DEV && <ReactQueryDevtools />}
    </QueryClientProvider>
  );
}
```

`queryClient`, query keys, `useActiveCompany` e o padrão de `api.ts`: skill `tanstack-query-supabase`.

### `src/app/router.tsx` — empresa ativa na URL + rotas lazy

```tsx
import { createBrowserRouter, redirect } from "react-router-dom";
import { queryClient } from "@/lib/query/client";
import { getSession } from "@/features/auth/api";
import { companyBySlugQuery } from "@/features/empresa/use-active-company";

async function requireSession() {
  if (!(await getSession())) throw redirect("/login");
  return null;
}

export const router = createBrowserRouter([
  { path: "/login", lazy: () => import("@/features/auth/pages/login.page") },
  {
    path: "/app",
    loader: requireSession,
    children: [
      // Sem empresa na URL: seletor com as empresas do usuário (ou cadastro da primeira)
      { index: true, lazy: () => import("@/features/empresa/pages/selecionar-empresa.page") },
      {
        path: ":empresa",
        // A URL só indica a empresa. A RLS de companies devolve null se o usuário não é membro ativo.
        loader: async ({ params }) => {
          await requireSession();
          const company = await queryClient.ensureQueryData(companyBySlugQuery(params.empresa ?? ""));
          if (!company) throw redirect("/app");
          return null;
        },
        lazy: () => import("@/features/empresa/company-layout"),
        children: [
          { index: true, lazy: () => import("@/features/dashboard/pages/dashboard.page") },
          { path: "financeiro/contas-pagar", lazy: () => import("@/features/financeiro/pages/contas-pagar.page") },
          { path: "f/:filial/caixa", lazy: () => import("@/features/caixa/pages/caixa.page") }, // tela da filial
        ],
      },
    ],
  },
]);
```

Trocar de empresa é navegar para outro `/app/:empresa`; duas abas em empresas diferentes funcionam. `lazy:` faz code splitting por rota (cada módulo exporta `Component`).

### `src/features/empresa/company-layout.tsx` — sair da empresa limpa o cache dela

```tsx
import { useEffect } from "react";
import { Outlet } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { qk } from "@/lib/query/keys";
import { AppShell } from "@/app/root-layout";
import { useActiveCompany } from "./use-active-company";

export function Component() {
  const company = useActiveCompany();
  const queryClient = useQueryClient();
  // Trocou de empresa ou desmontou: remove as queries que começam pelo companyId anterior.
  useEffect(() => () => queryClient.removeQueries({ queryKey: qk.company(company.id) }), [company.id, queryClient]);
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
```

## Bootstrap em 5 comandos

```bash
# 1. Cria projeto Vite (Node 22.12+; o mesmo valor vai no .nvmrc e no CI)
npm create vite@latest meu-saas -- --template react-ts
cd meu-saas && echo 22 > .nvmrc

# 2. Instala as dependências canônicas NAS VERSÕES do package.json acima
#    (cole o package.json e rode npm install; não use `npm i <pacote>` sem versão:
#    ele traz a major mais nova, que pode não bater com os exemplos das skills)
npm install --ignore-scripts
# 0 P0/P1 antes de seguir: skill $saas-shield-br:dependency-audit
#   (com o kit do Padrão SaaS: node scripts/security/deps-audit.mjs --root .)

# 3. Tailwind 3 init
npx tailwindcss@3 init -p

# 4. Inicia Supabase local
npx supabase init

# 5. Gera tipos do banco
npx supabase gen types typescript --linked > src/lib/supabase/types.ts
```

## Verificação rápida da arquitetura

Rode esses Greps. Cada match é red flag:

```bash
# Fronteira de portabilidade (o padrão traz o check completo, com linha de base)
node scripts/check-portabilidade.mjs

# Múltiplos createClient (deveria ser só 1)
grep -rn "createClient" src/ | grep -v "src/lib/supabase/client.ts"

# Supabase fora do adapter do módulo
grep -rnE "supabase\.(from|rpc|channel|storage)|functions\.invoke" src/ | grep -vE "src/features/[^/]+/api\.ts|src/lib/supabase/"

# Empresa lida do token (no arquétipo E ela vem da URL)
grep -rn "app_metadata" src/

# Revise à mão: toda query de tela no api.ts tem .eq("company_id", companyId)

# Service role no client
grep -rn "service_role\|SERVICE_ROLE_KEY" src/

# fetch() direto pra OpenAI/Anthropic/Gemini do frontend
grep -rn "api.openai\|api.anthropic\|generativelanguage.googleapis" src/

# process.env (deveria ser import.meta.env)
grep -rn "process.env" src/

# any em retorno de hook
grep -rn ": any" src/lib src/features
```

## Nota para o Codex

Gerado de `saas-builder-br/` (plugin Claude Code) por `scripts/build-codex-plugins.mjs`. `<plugin-root>` é a pasta que contém `.codex-plugin/`, dois níveis acima deste `SKILL.md`. Onde o texto manda acionar um agente ou subagente (Agent tool, `subagent_type`), use a skill de mesmo nome deste plugin (`$saas-builder-br:<nome>`) — nesta sessão ou num sub-agente do Codex, se disponível —, respeitando o modo de leitura/escrita que ela declara. Um `/comando` do Claude Code é a skill `$<plugin>:<comando>`.
