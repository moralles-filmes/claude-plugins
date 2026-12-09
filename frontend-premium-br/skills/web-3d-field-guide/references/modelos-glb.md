# Modelos reais (glTF / .glb)

`.glb` é o "JPEG do 3D": glTF num arquivo só. `.gltf` é o mesmo em vários arquivos. `.fbx`/`.obj` devem ser convertidos no Blender. `.usdz` só serve para AR da Apple, e `.splinecode` é o runtime do Spline.

## Onde conseguir

| Fonte | Bom para | Cuidado |
|---|---|---|
| Blender (próprio) | Qualquer coisa custom | Curva de aprendizado |
| Spline | Formas estilizadas e limpas; exporta .glb | Limpar no Blender se pesado |
| Poly Haven | Modelos, texturas e HDRIs CC0 | Acervo menor |
| Poly Pizza | Low-poly estilizado | Licença por item |
| Fab / Sketchfab | Acervo enorme | Licenças variam; arquivos gigantes |
| IA (Meshy, Tripo, Hunyuan3D) | Props e conceitos | Geometria suja; termos comerciais |
| CAD do cliente | Produto real | Milhões de polígonos: decimar |

**Licença:** CC0 = tudo liberado. CC-BY = dar crédito. Non-commercial = proibido em cliente. Tire print da licença no download.

## Checklist de export do Blender

- [ ] Ctrl+A → All Transforms (escala 1, rotação 0)
- [ ] Origem onde deve pivotar (geralmente centro-base)
- [ ] Só materiais **Principled BSDF** (node setups elaborados não exportam)
- [ ] Apagar objetos ocultos, materiais não usados e o que a câmera nunca vê
- [ ] Decimate em malhas densas
- [ ] Bake de iluminação e materiais procedurais em textura
- [ ] File → Export → glTF 2.0 → **glTF Binary (.glb)**, +Y Up, Apply Modifiers

## Compressão (o passo que todo mundo pula)

Export cru costuma ter 20–80 MB; comprimido, muitas vezes fica abaixo de 3 MB sem diferença visível.

```bash
npx @gltf-transform/cli inspect model.glb          # o que está pesando
npx @gltf-transform/cli optimize model.glb model-web.glb \
  --compress draco --texture-compress webp --texture-size 2048
```

Alternativa visual: arrastar o arquivo em gltf.report. Para geometria animada/skinned, teste `--compress meshopt` (precisa de `MeshoptDecoder`).

## Decoder Draco self-hosted (recomendado)

```bash
mkdir -p public/draco && cp node_modules/three/examples/jsm/libs/draco/draco_* public/draco/
```

Assim o decoder sai do próprio domínio: sem dependência de CDN externo e sem exceção na CSP. A versão bate com a do `three` instalado.

## Loader com barra de progresso, auto-fit e animação

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const manager = new THREE.LoadingManager();
manager.onProgress = (_url, loaded, total) => {      // conta arquivos, não bytes
  document.querySelector('.bar').style.width = `${(loaded / total) * 100}%`;
};
manager.onLoad = () => document.querySelector('.loader').classList.add('done');
manager.onError = (url) => console.error('Falha ao carregar', url);

const draco = new DRACOLoader();
draco.setDecoderPath('/draco/');
const loader = new GLTFLoader(manager);
loader.setDRACOLoader(draco);

let mixer;
loader.load('/models/sneaker.glb', (gltf) => {
  const model = gltf.scene;

  // Auto-centra e auto-escala QUALQUER modelo para ~3 unidades
  // (resolve o export em cm que fica 100× grande ou some de tão pequeno)
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3()).length();
  model.position.sub(box.getCenter(new THREE.Vector3()));
  const wrapper = new THREE.Group();
  wrapper.add(model);
  wrapper.scale.setScalar(3 / size);
  scene.add(wrapper);

  if (gltf.animations.length) {
    mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(gltf.animations[0]).play();
  }
});
// no loop: if (mixer) mixer.update(dt);
```

- O hit do raycast num modelo é uma malha filha: suba por `.parent` até achar o objeto marcado.
- Texturas que você carrega por conta própria precisam de `tex.colorSpace = THREE.SRGBColorSpace` (as do GLB já vêm certas).
