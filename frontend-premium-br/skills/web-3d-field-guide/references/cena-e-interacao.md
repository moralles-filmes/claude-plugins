# Cena base e interações (Three.js puro)

## Setup (Vite)

```bash
npm create vite@latest my-3d-site -- --template vanilla
cd my-3d-site && npm install && npm i -E three
npm run dev   # sempre pelo dev server: file:// bloqueia modelos por CORS
```

```
public/models/   ← .glb aqui, carregue como '/models/x.glb'
public/draco/    ← decoder Draco self-hosted (ver modelos-glb.md)
src/main.js  src/style.css
```

```html
<body>
  <img class="poster" src="/poster.webp" alt="..." />  <!-- fallback/LCP -->
  <canvas id="webgl" role="img" aria-label="Descreva o objeto 3D"></canvas>
  <script type="module" src="/src/main.js"></script>
</body>
```

```css
html, body { margin: 0; height: 100%; }
body { background: #0d0d10; }
#webgl { position: fixed; inset: 0; width: 100%; height: 100%; display: block; }
.poster { display: none; }
.no-webgl #webgl { display: none; }
.no-webgl .poster { display: block; }
```

## Primeira cena (esqueleto de todo projeto)

```js
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import './style.css';

const canvas = document.querySelector('#webgl');

// 1. RENDERER (com fallback)
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch {
  document.body.classList.add('no-webgl');
  throw new Error('WebGL indisponível');
}
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); // 3× = 9× pixels sem ganho visível
renderer.toneMapping = THREE.ACESFilmicToneMapping;    // rolloff de highlights como câmera

// 2. SCENE + ambiente de estúdio (reflexos e fill)
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0d0d10');
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

// 3. CAMERA (fov, aspect, near, far): near 0.1, valores menores causam flicker
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 0, 6);

// 4. MESH = GEOMETRY + MATERIAL
const knot = new THREE.Mesh(
  new THREE.TorusKnotGeometry(1, 0.32, 220, 32),
  new THREE.MeshStandardMaterial({ color: '#ff5a36', metalness: 0.6, roughness: 0.2 })
);
scene.add(knot);

// 5. LUZ-CHAVE (o environment faz o fill)
const sun = new THREE.DirectionalLight('#ffffff', 2);
sun.position.set(3, 4, 5);
scene.add(sun);

// 6. CONTROLES
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// 7. LOOP com delta time
let last = 0;
function tick(time) {
  const dt = Math.min((time - last) / 1000, 0.1);
  last = time;
  knot.rotation.y += dt * 0.4;
  controls.update();               // obrigatório com damping/autoRotate
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(tick);
```

Para aprender, quebre de propósito: troque a geometria (`SphereGeometry(1.4,64,64)`), use `metalness 1 / roughness 0` (cromo) e `0 / 1` (argila), FOV 90 (distorce) e remova `scene.environment` (fica chapado).

---

## A · Drag (OrbitControls domado)

```js
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.enablePan = false;               // não arrasta para fora da tela
controls.enableZoom = false;              // não sequestra a roda do mouse
controls.minPolarAngle = Math.PI * 0.25;  // não olha de cima
controls.maxPolarAngle = Math.PI * 0.6;   // nem de baixo
controls.autoRotate = true;
controls.autoRotateSpeed = 0.8;
```

**Armadilha mobile:** OrbitControls captura o toque. Em canvas full-screen o usuário não consegue rolar a página. Use só em canvas dentro de uma seção contida ou dispense em sites de scroll.

## B · Parallax de cursor (o toque "premium")

Sem OrbitControls. O segredo é o easing: encaixar seco parece barato, deslizar parece caro.

```js
const rig = new THREE.Group();   // grupo, para não brigar com outras rotações
rig.add(knot); scene.add(rig);

const pointer = { x: 0, y: 0 };
addEventListener('pointermove', (e) => {
  pointer.x = (e.clientX / innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / innerHeight) * 2 + 1;
});

const { damp } = THREE.MathUtils;
function tick(time) {
  const dt = Math.min((time - last) / 1000, 0.1); last = time;
  rig.rotation.y = damp(rig.rotation.y, pointer.x * 0.5, 4, dt);  // 3º arg maior = mais rápido
  rig.rotation.x = damp(rig.rotation.x, -pointer.y * 0.3, 4, dt);
  camera.position.x = damp(camera.position.x, pointer.x * 0.3, 3, dt); // profundidade real
  camera.lookAt(0, 0, 0);
  knot.rotation.z += dt * 0.2;   // movimento ocioso lento
  renderer.render(scene, camera);
}
```

Tilt entre 0,2 e 0,5 rad: o usuário deve *sentir* o movimento antes de *notar* que ele existe.

## C · Hover e click em objetos 3D (Raycaster)

```js
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2(10, 10);        // começa fora da tela
const clickables = [knot];
// Rotas internas fixas no código. NÃO confie em userData.url vindo de GLB de terceiros.
const ROUTES = { knot: '/work' };
knot.name = 'knot';

function setMouse(e) {
  const r = canvas.getBoundingClientRect();     // funciona com canvas não full-screen
  mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
  mouse.y = -((e.clientY - r.top) / r.height) * 2 + 1;
}
addEventListener('pointermove', setMouse);

function findTagged(obj) {                       // modelos: o hit é um filho, então sobe na árvore
  while (obj && !ROUTES[obj.name]) obj = obj.parent;
  return obj;
}

let hovered = null;
function updateHover() {                         // chame dentro do loop
  raycaster.setFromCamera(mouse, camera);
  const hit = raycaster.intersectObjects(clickables, true)[0];
  const obj = hit ? findTagged(hit.object) : null;
  if (obj === hovered) return;
  if (hovered) hovered.traverse((o) => o.isMesh && o.material.emissive?.set('#000000'));
  if (obj) obj.traverse((o) => o.isMesh && o.material.emissive?.set('#331100'));
  document.body.style.cursor = obj ? 'pointer' : '';
  hovered = obj;
}

// pointerdown também cobre toque (touch não tem hover)
canvas.addEventListener('pointerdown', (e) => {
  setMouse(e); updateHover();
  const url = hovered && ROUTES[hovered.name];
  if (url) location.assign(url);
});
```

- **Material compartilhado:** mudar `emissive` acende todas as malhas que usam o mesmo material. Faça `mesh.material = mesh.material.clone()` antes.
- Se precisar mesmo de URL vinda do modelo, aceite só caminho relativo: `/^\/[\w\-/]*$/.test(url)`.
- Ofereça também um link HTML equivalente (teclado e leitor de tela não chegam no canvas).

## D · Scroll-driven (GSAP ScrollTrigger)

O canvas **nunca rola**: ele fica fixo atrás das seções HTML, e a posição do scroll só move números da cena.

```html
<canvas id="webgl" aria-hidden="true"></canvas>
<main class="content">
  <section class="hero"><h1>Meet the Knot.</h1></section>
  <section class="feature"><h2>Engineered curves.</h2></section>
  <section class="cta"><a href="/shop">Get one</a></section>
</main>
```

```css
#webgl { position: fixed; inset: 0; pointer-events: none; } /* cliques chegam no HTML */
.content { position: relative; z-index: 1; }
.content section { min-height: 100vh; display: flex; align-items: center; padding: 0 8vw; }
```

```js
// npm i -E gsap   (todos os plugins do GSAP são gratuitos)
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
gsap.registerPlugin(ScrollTrigger);

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

if (!reduce) {   // reduced-motion: cena parada no enquadramento inicial
  const tl = gsap.timeline({
    defaults: { ease: 'none' },
    scrollTrigger: { trigger: '.content', start: 'top top', end: 'bottom bottom',
                     scrub: 1 /* 1 s de suavização; markers: true ao construir */ },
  });
  // números = posição na timeline; 2 passos ≈ 3 seções
  tl.to(knot.position, { x: 1.6 }, 0)
    .to(knot.rotation, { y: Math.PI }, 0)
    .to(camera.position, { z: 4.5 }, 0)
    .to(knot.position, { x: -1.6 }, 1)
    .to(knot.rotation, { x: Math.PI * 0.5 }, 1)
    .to(camera.position, { y: 0.8 }, 1);
}

// no loop: camera.lookAt(0, 0, 0);
```

- Remova do loop qualquer rotação que o GSAP anima nesse objeto, ou os dois vão brigar.
- Para smooth scroll use `lenis` (`npm i -E lenis`) sincronizado ao `gsap.ticker` (receita em futuristic-web-design). Desligue com reduced-motion. Só um smooth-scroll por página.
- Nunca trave nem sequestre o scroll: o usuário sempre consegue passar.
