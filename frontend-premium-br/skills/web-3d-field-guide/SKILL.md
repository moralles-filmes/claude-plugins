---
name: web-3d-field-guide
description: Guia de campo de engenharia para sites 3D interativos — escolher entre Spline, model-viewer, Three.js e React Three Fiber; montar a cena base (Vite + Three.js); interações (drag/OrbitControls, parallax com damp, hover/click com Raycaster, scroll com GSAP ScrollTrigger); pipeline de modelos GLB (fontes, licenças, export do Blender, compressão Draco/WebP com gltf-transform, auto-fit, animações); luz e materiais que parecem caros (HDRI, tone mapping, sombras, MeshPhysicalMaterial); orçamentos de performance com números; mobile, reduced-motion e fallback sem WebGL; tabela de debug ("por que está preto?") e checklist de deploy. Use ao implementar, depurar ou otimizar uma cena 3D na web, carregar/comprimir modelo .glb, decidir a stack 3D, ou quando a cena aparece preta/esticada/lenta. Para direção de arte, conceito e scroll storytelling premium, use junto com futuristic-web-design.
argument-hint: "[o que construir ou o sintoma do bug]"
---

# Web 3D — guia de campo

Base técnica para colocar 3D interativo numa página real, rodando a 60 fps num celular médio. Fonte: *Build 3D Websites* (Designed by Russ, ed. 2026), condensado e revisado com correções de segurança. As amostras de código do guia são de uso livre.

**Divisão de trabalho:** `futuristic-web-design` decide *o quê* e *por quê* (conceito, linguagem visual, narrativa de scroll). Esta skill decide *como* fazer funcionar, ficar bonito e rápido. Em projeto existente, leia o código, siga a identidade e as regras dele, e não imponha estética 3D se não foi pedida.

**No Padrão SaaS:** só em superfícies de marketing (site, landing, página de produto); nunca nas telas operacionais do app. Bibliotecas de execução entram por projeto, com versão exata, e são registradas como decisão (ARCHITECTURE §11; ADR em N2+). Lentidão medida vai para o `turbo`.

## 1. Escolha a stack (10 segundos)

| Situação | Use | Por quê |
|---|---|---|
| Sem código, precisa no ar esta semana / protótipo de visual | **Spline** | Editor visual, embed em Framer/Webflow. Runtime pesado; teto em lógica custom e performance |
| Só girar um produto (+ AR no celular) | **`<model-viewer>`** | Uma tag HTML, leve |
| Site já é React/Next | **React Three Fiber** + drei | Three.js como componentes |
| Custom, rápido, sem teto, qualquer stack | **Three.js** puro | Controle total, peso leve a médio |

Regra de bolso: **prototipe o visual no Spline, construa o definitivo em código** (exporte o `.glb` do Spline e refaça as interações). Alternativas sólidas: Babylon.js, PlayCanvas, Threlte (Svelte), TresJS (Vue), Needle Engine.

## 2. Modelo mental: um set de filmagem

Toda cena = **Scene** (palco) + **Mesh** (= Geometry + Material) + **Lights/Environment** + **Camera** + **Renderer** (tira a foto ~60×/s num `<canvas>`).

- Eixos: X direita, Y cima, Z vem na sua direção. **1 unidade = 1 metro** (o Blender exporta assim).
- `rotation` em radianos (`Math.PI` = 180°).
- **Orçamento de frame:** 16,7 ms a 60 Hz, 8,3 ms a 120 Hz. Cada luz, sombra, polígono e pixel gasta disso.
- **Interatividade = input → muda um número → o loop redesenha.**
- Movimento sempre multiplicado por `dt` (segundos por frame), senão roda 2× mais rápido em tela de 120 Hz. Para easing use `THREE.MathUtils.damp()`.

## 3. Fluxo de trabalho

1. **Stack** pela tabela acima. Instale só no projeto, com versão exata e lockfile (`npm i -E three gsap`). Nunca pacote global.
2. **Cena base**: [references/cena-e-interacao.md](references/cena-e-interacao.md) (setup Vite, cena comentada, resize, loop com `dt`).
3. **Uma ou duas interações por página**, nunca as quatro (drag, parallax, hover/click, scroll), no mesmo arquivo.
4. **Modelo real**: [references/modelos-glb.md](references/modelos-glb.md) (fontes, licença, export, compressão, loader com auto-fit).
5. **Luz antes de material**: [references/luz-e-materiais.md](references/luz-e-materiais.md).
6. **R3F / Spline / model-viewer**: [references/r3f-spline-modelviewer.md](references/r3f-spline-modelviewer.md).
7. **Performance, mobile, acessibilidade, debug e deploy**: [references/perf-debug-deploy.md](references/perf-debug-deploy.md).

## 4. Orçamentos (celular)

| Item | Confortável | Forçando |
|---|---|---|
| Arquivo do modelo hero | < 3 MB | 8 MB+ |
| Triângulos (cena toda) | < 300k | 1M+ |
| Textura | 1024–2048 px | 4096 px |
| Draw calls/frame | < 100 | 300+ |
| Luzes com sombra | 0–1 | 3+ |
| Pixel ratio | `min(dpr, 2)`; 1.5 em mobile | — |

Uma textura 2048² ocupa cerca de 16 MB de GPU descomprimida, não importa o tamanho do arquivo.

## 5. Regras de design 3D

1. Um herói, não um parque temático. O resto da página fica calmo.
2. O 3D precisa ter função (mostrar ângulos, revelar o interior, configurar). Se tirar não muda nada, tire.
3. Fotografe: FOV 25–40 para produto, câmera um pouco acima do olho, espaço negativo para a headline.
4. A luz é o estilo: environment + tone mapping antes de mexer em material.
5. Use 2–3 materiais tirados da paleta da marca.
6. Movimento com peso: tudo com easing, amplitudes pequenas (tilt de 0,2–0,5 rad). As coisas assentam em vez de parar seco.
7. Convide a interação com uma dica "arraste para girar" ou com o cursor `pointer`.
8. O carregamento faz parte do design: poster em menos de 1 s, depois fade para o 3D. Nunca tela em branco.
9. **Texto real fica em HTML** (crisp, selecionável, traduzível, acessível, indexável), nunca pintado no canvas.

## 6. Segurança e robustez (o guia original não cobre)

- **Draco decoder self-hosted**: copie `node_modules/three/examples/jsm/libs/draco/` para `public/draco/` e use `setDecoderPath('/draco/')`. Assim o site não depende do CDN do Google e não precisa abrir a CSP para ele.
- **`userData` vem do arquivo**: os `extras` de um GLB viram `userData`. Nunca use `userData.url` de modelo de terceiros direto em `location.href` (risco de URL `javascript:` ou de redirect aberto). Mapeie por nome do objeto para uma lista de rotas internas ou valide a URL (ver receita de hover/click).
- **Spline / CDNs** (`prod.spline.design`, jsdelivr): só com a CSP permitindo esses domínios e com versão fixada na URL.
- Criar o `WebGLRenderer` dentro de `try/catch`; se falhar, mostrar o poster.
- Licença de modelo/HDRI: CC0 = livre; CC-BY = dar crédito; Non-commercial = proibido em trabalho de cliente. Guarde um print da licença.
- Código 3D não fala com backend: dado da tela continua no adapter do projeto.

## 7. Checklist de entrega

- [ ] Poster/LCP em HTML; 3D entra com fade quando pronto
- [ ] Modelos comprimidos, hero < ~3 MB; `renderer.info` dentro do orçamento
- [ ] `dt` em todo movimento; pixel ratio limitado; render pausado fora da tela
- [ ] `prefers-reduced-motion` respeitado; fallback sem WebGL; `aria-label` ou `aria-hidden` no canvas
- [ ] Mobile: scroll não fica preso (sem OrbitControls em canvas full-screen); hover tem equivalente por toque
- [ ] Testado em iPhone Safari, Android Chrome, um aparelho de 3–4 anos e na rede "Fast 4G"
- [ ] Recursos com `dispose()` ao desmontar (SPA)
- [ ] OG image, título, meta description e headings reais
