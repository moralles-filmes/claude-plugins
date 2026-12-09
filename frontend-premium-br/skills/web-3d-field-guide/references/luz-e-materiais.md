# Fazer parecer caro: luz, cor, materiais, sombras

O que separa 3D amador de página de produto raramente é o modelo; é luz, cor e contenção. Quatro ajustes resolvem 80%:

1. **Environment (HDRI):** uma foto 360° de luz dá reflexos reais e fill suave (HDRIs de estúdio da Poly Haven).
2. **Tone mapping:** `ACESFilmic` para contraste cinematográfico; `AgX` ou `Neutral` quando a cor da marca precisa ficar fiel.
3. **Uma luz-chave:** directional vinda de cima e de lado. O environment faz o resto.
4. **Ancoragem:** sombra suave embaixo, para o objeto parecer *pousado* e não flutuando.

```js
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
// three antigo: RGBELoader de 'three/addons/loaders/RGBELoader.js'

renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.1;

new HDRLoader().load('/hdr/studio_small_1k.hdr', (hdr) => {
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = hdr;          // luz + reflexos
  // scene.background = hdr;        // só se quiser VER o HDRI
  scene.environmentIntensity = 1;
});
```

Use HDRI de 1k–2k; acima disso é só peso.

## Materiais

Por padrão use `MeshStandardMaterial`. `MeshPhysicalMaterial` só quando precisar dos extras, porque custa mais GPU.

| Visual | Configuração |
|---|---|
| Plástico fosco | `metalness: 0, roughness: 0.6` |
| Metal escovado | `metalness: 1, roughness: 0.35` |
| Cromo | `metalness: 1, roughness: 0.05` (precisa de environment) |
| Pintura de carro | Physical: `clearcoat: 1, clearcoatRoughness: 0.1` |
| Vidro | Physical: `transmission: 1, thickness: 0.5, roughness: 0.05, ior: 1.5` |
| Bolha / holográfico | Physical: `iridescence: 1` |
| Tecido | Physical: `sheen: 1, sheenColor` |
| Brilhante | `emissive: '#ff5a36', emissiveIntensity: 2` (+ bloom) |

Use 2–3 materiais, com cores tiradas da paleta da marca.

## Sombras (da mais barata para a mais cara)

1. **Baked:** renderize a sombra no Blender numa textura aplicada a um plano de chão. Não custa nada em runtime e fica a mais bonita, mas só serve quando os objetos se movem pouco.
2. **Blob falso:** plano com PNG de gradiente radial suave embaixo do objeto. Convence demais em produto flutuante. (Em R3F: `<ContactShadows>`.)
3. **Tempo real:** serve para tudo, mas é a mais cara. No máximo uma luz:

```js
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);  // 2048 no máximo
sun.shadow.bias = -0.0005;           // corrige "shadow acne" (listras)
model.traverse((o) => { if (o.isMesh) o.castShadow = true; });
floor.receiveShadow = true;
```

## Pós-processamento: use como pimenta

Bloom, DOF e film grain (`postprocessing` ou `EffectComposer`; em R3F `@react-three/postprocessing`) reprocessam todos os pixels. Adicione um efeito, teste num celular e só então decida. Com pós-processamento o `antialias` nativo se perde: use um passe SMAA/FXAA.
