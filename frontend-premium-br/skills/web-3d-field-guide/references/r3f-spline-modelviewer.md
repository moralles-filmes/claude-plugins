# R3F, Spline e model-viewer

## model-viewer: o 3D mais rápido possível

Para quando o objetivo é só girar um produto:

```html
<script type="module"
  src="https://cdn.jsdelivr.net/npm/@google/model-viewer@4.0.0/dist/model-viewer.min.js"></script>

<model-viewer src="/models/sneaker.glb" alt="Tênis de corrida vermelho"
  camera-controls auto-rotate shadow-intensity="1" ar
  poster="/poster.webp" style="width:100%; height:500px"></model-viewer>
```

- `ar` mostra o botão "ver no seu espaço" nos celulares compatíveis. `alt` é lido pelo leitor de tela, então descreva o objeto.
- Prefira `npm i -E @google/model-viewer` e importar pelo bundler. Se usar o CDN, fixe a versão e libere o domínio na CSP.

## React Three Fiber + drei

```bash
npm create vite@latest my-r3f -- --template react && cd my-r3f
npm i -E three @react-three/fiber @react-three/drei
```

```jsx
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, useGLTF, Float, ContactShadows, PresentationControls } from '@react-three/drei';
import { useRef } from 'react';
import { useNavigate } from 'react-router'; // ou o roteador do projeto

function Sneaker(props) {
  const { scene } = useGLTF('/models/sneaker.glb', '/draco/'); // decoder self-hosted
  const ref = useRef();
  useFrame((_, delta) => { ref.current.rotation.y += delta * 0.3; }); // nada de setState aqui
  return <primitive ref={ref} object={scene} {...props} />;
}

export default function Hero() {
  const navigate = useNavigate();
  return (
    <Canvas camera={{ position: [0, 0, 6], fov: 35 }} dpr={[1, 2]}>
      <Environment preset="studio" />
      <PresentationControls global snap polar={[-0.3, 0.3]}>
        <Float speed={2} floatIntensity={0.6}>
          <Sneaker scale={1.5}
            onClick={() => navigate('/shop')}
            onPointerOver={() => (document.body.style.cursor = 'pointer')}
            onPointerOut={() => (document.body.style.cursor = '')} />
        </Float>
      </PresentationControls>
      <ContactShadows position={[0, -1.4, 0]} opacity={0.5} blur={2.5} />
    </Canvas>
  );
}
```

- O pai do `<Canvas>` precisa de altura (`#root { height: 100vh }`), senão nada aparece.
- Hover e click são props. `dpr={[1, 2]}` limita o pixel ratio.
- `Environment preset` baixa o HDRI de um CDN. Em produção, passe `files="/hdr/studio.hdr"` self-hosted.
- Em Next.js: `dynamic(() => import('./Hero'), { ssr: false })` e poster enquanto carrega.
- R3F descarta recursos ao desmontar. Objetos criados à mão fora do JSX ainda precisam de `dispose()`.
- Medir FPS: `r3f-perf`.

## Spline, do jeito certo

Fluxo: **desenhe** com formas simples → adicione **States** (Base, Hover) e **Events** (Mouse Hover, Mouse Down, Scroll, Follow, Look At) → **exporte** (URL pública/Viewer, Code export React/vanilla, ou embed nativo em Framer/Webflow).

```jsx
// npm i -E @splinetool/react-spline @splinetool/runtime
import Spline from '@splinetool/react-spline';

export default function Hero() {
  function onLoad(app) {
    const cube = app.findObjectByName('Cube');
    // cube.position.y = 50; app.emitEvent('mouseHover', 'Cube');
  }
  return <Spline scene="https://prod.spline.design/SEU-ID/scene.splinecode" onLoad={onLoad} />;
}
```

Para deixar a cena rápida:

- [ ] Reduza a qualidade/segmentos das geometrias (a esfera padrão é densa demais)
- [ ] Use menos luzes e desligue sombra de tudo que não precisa
- [ ] Não empilhe materiais de vidro, blur e noise, que são os mais caros
- [ ] Comprima imagens e ligue as otimizações do export
- [ ] Mostre uma imagem estática primeiro e carregue a cena depois que a página aparecer; em celular fraco, considere ficar só na imagem

**Quando sair do Spline:** o runtime é pesado e lógica complexa fica difícil. A saída é exportar o `.glb` e refazer as interações em Three.js ou R3F.
