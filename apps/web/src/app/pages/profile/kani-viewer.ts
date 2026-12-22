/**
 * 卡尼 3D 檢視器（three.js）——「表情動作」分頁用。
 * 這個檔案只會在打開「表情動作」分頁時動態載入，three.js 不進首屏 bundle。
 * 素材：assets/kani/3d/（starsheep.glb、13 張表情貼圖、manifest.json，來自 StarSheep three.js 素材包 1218）。
 *
 * - 只能左右拖曳旋轉（鎖住上下角度、不縮放），畫布設 touch-action: pan-y，手指在模型上也能上下捲頁面。
 * - 選表情＝換身體貼圖；選動作＝播該動作，播完淡回待機。
 * - 動畫資料用未壓縮的關鍵影格（壓縮版的量化會讓骨頭每格微微抖動，見 assets/kani/3d/README.md）。
 */
import {
  AnimationAction,
  AnimationMixer,
  CircleGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  LoopOnce,
  Material,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Timer,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface KaniClip {
  name: string;
  label: string;
  duration: number;
  loop: boolean;
}

export interface KaniManifest {
  model: string;
  face_material: string;
  default_expression: string;
  clips: KaniClip[];
  expressions: { key: string; label: string; texture: string }[];
}


const BASE = 'assets/kani/3d/';
const FLEECE_TINT = 1;
/**
 * 身體貼圖的奶油色（羊毛、臉、白袖口）在網頁上比 Blender 算圖亮、偏粉（算圖有毛髮自身陰影）。
 * 只對亮而不飽和的貼圖顏色乘上這個值，深藍、紅、金等布料顏色不受影響。
 */
const CREAM_TINT = '0.66, 0.645, 0.635';
const POLAR = 1.4; // 鏡頭固定稍微由上往下看（弧度，0＝正上方）

export class KaniViewer {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 0.05, 50);
  private readonly controls: OrbitControls;
  private readonly timer = new Timer();
  private readonly resize: ResizeObserver;
  private readonly visibility: IntersectionObserver;
  private readonly texLoader = new TextureLoader();
  private readonly faces = new Map<string, Texture>();
  private envTexture: Texture | null = null;
  private mixer: AnimationMixer | null = null;
  private actions: Record<string, AnimationAction> = {};
  private active: AnimationAction | null = null;
  private faceMats: MeshStandardMaterial[] = [];
  private turn: { from: number; to: number; t: number } | null = null;
  private disposed = false;

  /** 單次動作播完、自動回到待機時通知外面 */
  onClipChange: (name: string) => void = () => undefined;

  private constructor(
    private readonly host: HTMLElement,
    readonly manifest: KaniManifest,
  ) {
    const r = (this.renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }));
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = NeutralToneMapping;
    r.toneMappingExposure = 0.8;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    const cv = r.domElement;
    cv.style.display = 'block';
    host.appendChild(cv);

    // 光源：RoomEnvironment 當環境光（金屬勳章、金邊才有反光），再加暖色主光、補光、輪廓光，接近 Blender 算圖的亮度
    const pmrem = new PMREMGenerator(r);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.8;

    this.scene.add(new HemisphereLight('#ffffff', '#b9ada0', 0.35));
    const key = new DirectionalLight('#fff7ee', 1.4);
    key.position.set(1.4, 2.8, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.radius = 4;
    key.shadow.bias = -0.0005;
    Object.assign(key.shadow.camera, { left: -0.9, right: 0.9, top: 1.4, bottom: -0.3, near: 0.5, far: 8 });
    this.scene.add(key);
    const fill = new DirectionalLight('#eef4ff', 0.4);
    fill.position.set(-2.4, 1.2, 2);
    this.scene.add(fill);
    const rim = new DirectionalLight('#ffffff', 0.9);
    rim.position.set(-0.8, 2.2, -2.6);
    this.scene.add(rim);
    const ground = new Mesh(new CircleGeometry(0.9, 48), new ShadowMaterial({ opacity: 0.18, color: new Color('#5a4030') }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    this.camera.position.setFromSphericalCoords(2.75, POLAR, 0);
    this.camera.position.y += 0.52;
    const c = (this.controls = new OrbitControls(this.camera, cv));
    c.target.set(0, 0.52, 0);
    c.enableDamping = true;
    c.enablePan = false;
    c.enableZoom = false;
    c.minPolarAngle = c.maxPolarAngle = POLAR;
    c.rotateSpeed = 0.8;
    c.addEventListener('start', () => (this.turn = null));
    // OrbitControls 會把畫布設成 touch-action: none（整頁捲不動）；改成 pan-y：上下滑交給瀏覽器捲頁面，左右滑才旋轉
    cv.style.touchAction = 'pan-y';
    c.update();

    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
    // 捲出畫面或分頁被隱藏時停止算圖，省手機電量
    this.visibility = new IntersectionObserver(([e]) => r.setAnimationLoop(e?.isIntersecting ? () => this.frame() : null));
    this.visibility.observe(host);
  }

  static async create(host: HTMLElement): Promise<KaniViewer> {
    const res = await fetch(`${BASE}manifest.json`);
    if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
    const manifest = (await res.json()) as KaniManifest;
    const viewer = new KaniViewer(host, manifest);
    try {
      await viewer.load();
    } catch (e) {
      viewer.dispose();
      throw e;
    }
    return viewer;
  }

  private async load(): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(BASE + this.manifest.model);
    if (this.disposed) {
      disposeTree(gltf.scene);
      return;
    }
    const root = gltf.scene;
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      const mat = o.material as MeshStandardMaterial;
      if (mat.name === this.manifest.face_material && !this.faceMats.includes(mat)) {
        this.faceMats.push(mat);
        mat.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            float kaniCream = smoothstep(0.5, 0.7, min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b));
            diffuseColor.rgb *= mix(vec3(1.0), vec3(${CREAM_TINT}), kaniCream);`,
          );
        };
        mat.customProgramCacheKey = () => 'kani-cream';
      }
      // 下巴的羊毛圈（ChinFleece）顏色在模型材質裡已對齊 1222 新貼圖的羊毛色；要再壓暗就調 FLEECE_TINT
      if (mat.name === 'ChinFleece' && !mat.userData['tinted']) {
        mat.color.multiplyScalar(FLEECE_TINT);
        mat.userData['tinted'] = true;
      }
    });
    // 模型內建的身體貼圖換掉後就不在場景裡了，記下來讓 dispose 一併釋放
    const builtIn = this.faceMats[0]?.map;
    if (builtIn) this.faces.set('__gltf', builtIn);
    this.scene.add(root);

    const mixer = (this.mixer = new AnimationMixer(root));
    for (const clip of gltf.animations) {
      const a = mixer.clipAction(clip);
      const meta = this.manifest.clips.find((x) => x.name === clip.name);
      if (!meta?.loop) {
        a.setLoop(LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      this.actions[clip.name] = a;
    }
    mixer.addEventListener('finished', (e) => {
      if (e.action !== this.active) return; // 播到一半被換掉的動作，不要把新動作切回待機
      this.play('idle');
      this.onClipChange('idle');
    });
    this.play('idle', 0);
  }

  play(name: string, fade = 0.25): void {
    const next = this.actions[name];
    if (!next) return;
    if (next === this.active && next.loop !== LoopOnce) return; // 已在播的循環動作（待機）不要從頭來
    next.reset().play();
    if (this.active && this.active !== next) this.active.crossFadeTo(next, fade, false);
    this.active = next;
  }

  setExpression(key: string): void {
    const e = this.manifest.expressions.find((x) => x.key === key);
    if (!e) return;
    let tex = this.faces.get(key);
    if (!tex) {
      tex = this.texLoader.load(BASE + e.texture);
      tex.flipY = false; // glTF 的 UV 方向
      tex.colorSpace = SRGBColorSpace;
      tex.anisotropy = 4;
      this.faces.set(key, tex);
    }
    for (const m of this.faceMats) {
      m.map = tex;
      m.needsUpdate = true;
    }
  }

  /** 鏡頭平滑轉到某個水平角度（0＝正面） */
  turnTo(az = 0): void {
    const from = this.controls.getAzimuthalAngle();
    const delta = Math.atan2(Math.sin(az - from), Math.cos(az - from)); // 走最短的方向
    if (Math.abs(delta) > 0.01) this.turn = { from, to: from + delta, t: 0 };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.visibility.disconnect();
    this.resize.disconnect();
    this.controls.dispose();
    this.mixer?.stopAllAction();
    disposeTree(this.scene);
    this.faces.forEach((t) => t.dispose());
    this.envTexture?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private fit(): void {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    // 窄畫面時把鏡頭拉遠，讓整隻羊（含舉起的手）都在畫面內
    this.camera.fov = w / h < 0.85 ? 34 : 30;
    this.camera.updateProjectionMatrix();
  }

  private frame(): void {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.1);
    this.mixer?.update(dt);
    if (this.turn) {
      const tr = this.turn;
      tr.t = Math.min(1, tr.t + dt / 0.7);
      const k = 1 - Math.pow(1 - tr.t, 3);
      const az = tr.from + (tr.to - tr.from) * k;
      const dist = this.camera.position.distanceTo(this.controls.target);
      this.camera.position.setFromSphericalCoords(dist, POLAR, az).add(this.controls.target);
      if (tr.t >= 1) this.turn = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}

function disposeTree(root: Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    const mats: Material[] = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof Texture) v.dispose();
      m.dispose();
    }
  });
}
