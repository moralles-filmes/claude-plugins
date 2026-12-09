# Performance, mobile, acessibilidade, debug e deploy

## Performance, por ordem de impacto

Uma cena linda a 20 fps parece pior que uma simples a 60.

| Correção | Por quê |
|---|---|
| Limitar pixel ratio a 2 (1.5 mobile) | Tela 3× renderiza 9× os pixels de 1× |
| Menos draw calls | Cada mesh+material é uma chamada. Juntar malhas no Blender, compartilhar materiais, `InstancedMesh` para repetidos |
| Sombra fake ou baked | Sombra em tempo real renderiza a cena de novo, do ponto de vista da luz, a cada frame |
| Texturas menores | Memória de GPU é o assassino silencioso no celular. 1–2K, reutilizar |
| Não renderizar fora da tela | Bateria |
| Lazy-load do 3D | Poster primeiro; Three.js e modelo depois |
| `dispose()` ao desmontar (SPA) | `geometry`, `material`, `texture`, `renderer`, senão vaza memória entre páginas |

```js
// Pausa fora da tela (tick = função do loop, nomeada)
const io = new IntersectionObserver(([entry]) => {
  renderer.setAnimationLoop(entry.isIntersecting ? tick : null);
});
io.observe(canvas);

// Quanto está custando (logar de vez em quando)
console.log(renderer.info.render.calls, 'draw calls', renderer.info.render.triangles, 'triângulos');

// Lazy-load: só importa o 3D quando o navegador estiver ocioso
requestIdleCallback?.(() => import('./scene.js')) ?? setTimeout(() => import('./scene.js'), 200);
```

**Teste num celular real e médio.** O notebook mente: use um Android de 3–4 anos em modo economia de energia (se roda liso ali, roda em qualquer lugar) e acompanhe com `stats.js` ou `r3f-perf`.

## Não quebre a página de ninguém

**1. Reduced motion** (vestibular: girar e mergulhar pode causar enjoo físico):

```js
const mq = matchMedia('(prefers-reduced-motion: reduce)');
function applyMotionPref() {
  controls.autoRotate = !mq.matches;
  // parallax/scroll: desligar ou cortar para ~20% da intensidade
}
mq.addEventListener('change', applyMotionPref); applyMotionPref();
```

**2. Fallback sem WebGL** (o three atual exige WebGL 2):

```js
function hasWebGL() {
  try { return !!document.createElement('canvas').getContext('webgl2'); }
  catch { return false; }
}
if (!hasWebGL()) document.body.classList.add('no-webgl');
// CSS: .no-webgl #webgl { display:none }  .no-webgl .poster { display:block }
```

Também envolva o `new WebGLRenderer()` em try/catch e trate `webglcontextlost`.

**3. Canvas compreensível:** use `role="img" aria-label="Modelo 3D do tênis vermelho"` quando o 3D carrega informação, ou `aria-hidden="true"` quando for decorativo. Conteúdo importante precisa de equivalente em HTML.

**Checklist mobile**

- [ ] Cena mais simples em tela pequena: menos objetos, sem sombra, DPR 1.5
- [ ] Nunca prender o scroll (sem OrbitControls full-screen em página que rola)
- [ ] Reenquadrar para retrato: afastar a câmera ou colocar o modelo acima do texto
- [ ] Todo hover tem equivalente por toque
- [ ] Poster em menos de 1 s; 3D entra com fade

## Debug: "por que está preto?"

Abra o console primeiro (Ctrl+Shift+J).

| Sintoma | Causa comum | Correção |
|---|---|---|
| Tela preta/vazia | Câmera dentro do objeto ou em 0,0,0 | `camera.position.z = 6`; ver erros no console |
| Modelo vira silhueta preta | Sem luz e sem environment | `scene.environment` |
| Modelo não aparece | 100× grande ou pequeno demais | Auto-fit (modelos-glb.md) |
| Cores lavadas/cinzas | Color space da textura | `tex.colorSpace = THREE.SRGBColorSpace` |
| Esticado/achatado | Aspect não atualizado | Handler de resize |
| Borrado no celular | Sem pixel ratio | `setPixelRatio(Math.min(devicePixelRatio, 2))` |
| Bordas serrilhadas | Sem AA (ou perdido no pós) | `antialias: true` ou passe SMAA/FXAA |
| Superfícies piscando | Faces sobrepostas ou `near` minúsculo | `near = 0.1`; corrigir a malha |
| Vidro estranho / transparência bugada | Ordenação de transparência | `transmission`, ou `depthWrite: false` |
| Sombra listrada | Shadow acne | `shadow.bias = -0.0005` |
| Modelo 404 / CORS | Caminho errado ou `file://` | Arquivo em `public/`, caminho `'/models/x.glb'`, dev server |
| Página não rola no celular | Controles capturaram o toque | Tirar OrbitControls full-screen |
| Mais rápido em algumas telas | Sem delta time | Multiplicar por `dt` |
| Draco falha | Decoder path errado ou CSP | Conferir `/draco/` servido e CSP |

**Ferramentas:** `lil-gui` (sliders para achar o valor certo e depois fixar no código), `stats.js` (FPS), Spector.js (inspeciona cada draw call), threejs.org/editor (abrir modelo), gltf.report (inspecionar e corrigir GLB), `scene.add(new THREE.AxesHelper(2))` (mostra para onde X/Y/Z apontam).

## Ship it

```bash
npm run build     # gera /dist otimizado
npm run preview   # testa o build de produção localmente
```

Deploy: Vercel (`git push` ou `npx vercel`), Netlify (arrastar `dist`) ou Cloudflare Pages (build `npm run build`, output `dist`).

**Checklist pré-lançamento**

- [ ] iPhone Safari + Android Chrome + um aparelho mais velho/barato
- [ ] DevTools com rede "Fast 4G"
- [ ] Lighthouse: o LCP deve ser o poster, não o 3D
- [ ] Reduced motion e fallback sem WebGL funcionando (DevTools → Rendering)
- [ ] Modelos comprimidos, hero < ~3 MB
- [ ] Imagem Open Graph (screenshot da cena), título, meta description e headings reais
- [ ] CSP cobrindo só os domínios realmente usados (CDNs, Spline)
- [ ] Gravar a tela para as redes sociais

**WebGPU:** o three tem `WebGPURenderer` (cai para WebGL 2 quando não há WebGPU) e a linguagem de shading TSL. Vale explorar depois do básico; para projetos de produção, `WebGLRenderer` continua sendo o padrão estável.

## Plano de 14 dias (para treinar)

1–2: cena base de memória · 3: OrbitControls domado → parallax com `damp` · 4: três formas clicáveis com glow · 5–6: modelo CC0 comprimido com auto-fit e animação · 7: dia de luz (3 HDRIs, todos os tone mappings, sombra blob) · 8–9: landing de 3 seções com scroll GSAP · 10: polish (loader, poster, reduced-motion, dica "arraste") · 11: passada de performance no celular · 12: refazer em R3F ou Spline · 13: deploy + checklist · 14: gravar um clipe de 15 s.

Ideias de portfólio: página de produto com scroll, logo 3D que segue o cursor, configurador de cores e materiais, sala low-poly de portfólio, scroll story.
