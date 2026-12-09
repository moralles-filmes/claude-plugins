# CHANGELOG

## [1.1.0] — 2026-12-09

### Adicionado
- Skill `web-3d-field-guide`: engenharia de base para 3D na web, condensada do guia *Build 3D Websites* (Designed by Russ, ed. 2026; código de uso livre). Cobre a escolha entre Spline, model-viewer, Three.js e R3F, a cena base comentada, as quatro interações (drag, parallax com `damp`, Raycaster, ScrollTrigger), o pipeline GLB (licenças, export do Blender, `gltf-transform`, auto-fit), luz e materiais, orçamentos numéricos, reduced-motion e fallback, tabela de debug e checklist de deploy.
- Correções de segurança em relação ao guia original: decoder Draco servido pelo próprio site (sem CDN do Google nem exceção na CSP), navegação por lista de rotas internas em vez de `userData.url` vindo do GLB (evita `javascript:` e redirect aberto), `WebGLRenderer` em `try/catch` com poster, e reduced-motion que desliga de fato a timeline de scroll.
- `futuristic-web-design` aponta para a skill irmã.

## [1.0.0] — 2026-11-06

### Adicionado
- Skill `futuristic-web-design`: direção de arte, escolha de biblioteca, orçamento de performance mobile, reduced-motion e acessibilidade, com escopo restrito a superfícies de marketing e regras do Padrão SaaS (dependência registrada, portabilidade, precedência com turbo e padrao-saas:mudanca).
- Referências: `catalogo.md` (10 bibliotecas, versões e peers conferidos em 2026-11-06), `receitas.md`, `orcamento-e-a11y.md`, `react-bits-shadcn.md`.
- Skill `web-animation-design`, cópia sem alteração de `vercel-labs/open-agents@cf865e9` (MIT).
- MCPs `magicui` (`@magicuidesign/mcp@2.0.0`) e `shadcn` (`shadcn@4.22.1`), fixados em versões publicadas há mais de 14 dias. O pacote do Magic UI foi inspecionado: só faz GET em `magicui.design`, não executa processo nem escreve em disco.
